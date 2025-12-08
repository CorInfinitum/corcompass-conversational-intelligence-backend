import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const queuesConfig = require('../../config/queues.json');

export default async function taskrouterEventRoutes(fastify) {
  fastify.post('/taskrouter-event-handler', async (request, reply) => {
    const { twilioClient, scheduler } = fastify;
    const event = request.body;

    fastify.log.info('========================================');
    fastify.log.info('TaskRouter Event Received');
    fastify.log.info('========================================');

    // Event Streams sends data in event[0] or as a JSON array
    let cloudEvent;
    if (Array.isArray(event)) {
      cloudEvent = event[0];
      fastify.log.info('Event data found in array');
    } else {
      cloudEvent = event;
    }

    fastify.log.info({
      type: cloudEvent.type,
      source: cloudEvent.source,
      time: cloudEvent.time
    }, 'CloudEvent Wrapper');

    // The actual TaskRouter data is in the 'data' property
    const eventData = cloudEvent.data || cloudEvent;

    fastify.log.info({
      eventType: eventData.event_type || eventData.EventType,
      taskSid: eventData.task_sid || eventData.TaskSid,
      workspaceSid: eventData.workspace_sid || eventData.WorkspaceSid,
      workflowSid: eventData.workflow_sid || eventData.WorkflowSid,
      taskQueueSid: eventData.task_queue_sid || eventData.TaskQueueSid,
      taskQueueName: eventData.task_queue_name || eventData.TaskQueueName,
      workerSid: eventData.worker_sid || eventData.WorkerSid,
      workerName: eventData.worker_name || eventData.WorkerName,
      reservationSid: eventData.reservation_sid || eventData.ReservationSid,
      timestamp: eventData.timestamp || eventData.Timestamp
    }, 'TaskRouter Event Data');

    // Parse TaskAttributes if it exists - check both eventData and payload
    const taskAttributes = eventData.task_attributes
      || eventData.TaskAttributes
      || eventData.payload?.task_attributes
      || eventData.payload?.TaskAttributes;
    let parsedAttributes = null;
    if (taskAttributes) {
      try {
        parsedAttributes = typeof taskAttributes === 'string'
          ? JSON.parse(taskAttributes)
          : taskAttributes;
        fastify.log.info({ taskAttributes: parsedAttributes }, 'Task Attributes');
      } catch (parseError) {
        fastify.log.info({ taskAttributesRaw: taskAttributes }, 'Task Attributes (raw)');
      }
    }

    const eventType = cloudEvent.type;
    fastify.log.info({ eventType }, 'Processing event type');

    // Handle reservation.completed event for intelligence processing
    const isReservationCompleted = eventType === 'com.twilio.taskrouter.reservation.completed';

    if (isReservationCompleted) {
      fastify.log.info('Reservation completed event detected');

      // Log full event data for debugging
      fastify.log.info({ eventDataKeys: Object.keys(eventData) }, 'Event data keys');

      // Check if the queue is enabled for transcription (by account SID)
      const accountSid = eventData.account_sid || eventData.AccountSid;
      const taskQueueSid = eventData.task_queue_sid
        || eventData.TaskQueueSid
        || eventData.payload?.task_queue_sid
        || eventData.payload?.TaskQueueSid;
      const accountConfig = queuesConfig[accountSid] || {};
      const enabledQueues = accountConfig.enabledQueues || [];

      fastify.log.info({ accountSid, taskQueueSid }, 'Checking queue eligibility');

      if (!enabledQueues.includes(taskQueueSid)) {
        fastify.log.info({ accountSid, taskQueueSid, enabledQueues }, 'Queue not enabled for transcription, skipping');
        return {
          success: true,
          message: 'Queue not enabled for transcription',
          accountSid,
          taskQueueSid,
          eventType
        };
      }

      fastify.log.info({ accountSid, taskQueueSid }, 'Queue is enabled - processing intelligence');

      // Log full event data and attributes for debugging
      fastify.log.info({ fullEventData: eventData }, 'Full event data');
      fastify.log.info({ parsedAttributes }, 'Parsed attributes');

      // Parse publisher_metadata
      let publisherMetadata = null;
      if (eventData.publisher_metadata) {
        try {
          publisherMetadata = typeof eventData.publisher_metadata === 'string'
            ? JSON.parse(eventData.publisher_metadata)
            : eventData.publisher_metadata;
          fastify.log.info({ publisherMetadata }, 'Publisher metadata');
        } catch (e) {
          fastify.log.warn('Could not parse publisher_metadata');
        }
      }

      // Determine channel type from task attributes
      const channelType = parsedAttributes?.channelType
        || parsedAttributes?.channel_type
        || parsedAttributes?.taskChannelUniqueName
        || 'voice';

      fastify.log.info({ channelType }, 'Detected channel type');

      const taskSid = eventData.task_sid || eventData.TaskSid;
      const delayMs = 5 * 60 * 1000; // 5 minutes

      // Handle based on channel type
      if (channelType === 'voice' || channelType === 'phone') {
        // Voice channel - process recording
        return await handleVoiceChannel(fastify, {
          parsedAttributes,
          publisherMetadata,
          taskSid,
          eventType,
          delayMs,
          twilioClient,
          scheduler
        });
      } else if (channelType === 'chat' || channelType === 'whatsapp' || channelType === 'sms' || channelType === 'web') {
        // Conversation channel - process conversation export immediately
        return await handleConversationChannel(fastify, {
          parsedAttributes,
          taskSid,
          eventType
        });
      } else {
        fastify.log.info({ channelType }, 'Unknown channel type, attempting voice processing');
        return await handleVoiceChannel(fastify, {
          parsedAttributes,
          publisherMetadata,
          taskSid,
          eventType,
          delayMs,
          twilioClient,
          scheduler
        });
      }
    }

    fastify.log.info('========================================');

    return {
      success: true,
      message: 'Event received and logged',
      eventType: eventData.event_type || eventData.EventType,
      taskSid: eventData.task_sid || eventData.TaskSid
    };
  });
}

async function handleVoiceChannel(fastify, { parsedAttributes, publisherMetadata, taskSid, eventType, delayMs, twilioClient, scheduler }) {
  // Get the conference SID
  const conferenceSid = parsedAttributes?.conference?.sid
    || publisherMetadata?.conference_sid;

  fastify.log.info({ conferenceSid }, 'Extracted conference SID');

  if (!conferenceSid) {
    fastify.log.warn({
      parsedAttributeKeys: parsedAttributes ? Object.keys(parsedAttributes) : 'null'
    }, 'No conference SID found');
    return {
      success: true,
      message: 'Reservation completed but no conference SID found',
      eventType
    };
  }

  // Fetch recordings from the conference
  let recordingSid = null;
  try {
    const recordings = await twilioClient.conferences(conferenceSid).recordings.list({ limit: 1 });
    if (recordings.length > 0) {
      recordingSid = recordings[0].sid;
      fastify.log.info({ recordingSid, conferenceSid }, 'Found conference recording');
    }
  } catch (error) {
    fastify.log.error({ error: error.message, conferenceSid }, 'Error fetching conference recordings');
  }

  if (!recordingSid) {
    fastify.log.warn({ conferenceSid }, 'No recording found for conference');
    return {
      success: true,
      message: 'Reservation completed but no recording found for conference',
      eventType
    };
  }

  // Schedule job to process recording
  scheduler.schedule({
    type: 'voice',
    recordingSid,
    conferenceSid,
    taskSid,
    scheduledAt: new Date().toISOString()
  }, delayMs);

  fastify.log.info({
    type: 'voice',
    recordingSid,
    conferenceSid,
    taskSid,
    delayMinutes: 5
  }, 'Voice recording processing scheduled');

  return {
    success: true,
    message: 'Voice recording processing scheduled for 5 minutes',
    recordingSid,
    conferenceSid,
    eventType
  };
}

async function handleConversationChannel(fastify, { parsedAttributes, taskSid, eventType }) {
  const { config } = fastify;
  const { INTELLIGENCE_SERVICE_SID, CONVERSATION_SERVICE_SID, ACCOUNT_SID, AUTH_TOKEN } = config;

  // Get the conversation SID from task attributes
  const conversationSid = parsedAttributes?.conversationSid
    || parsedAttributes?.conversation_sid
    || parsedAttributes?.conversations?.conversation_sid;

  fastify.log.info({ conversationSid }, 'Extracted conversation SID');

  if (!conversationSid) {
    fastify.log.warn({
      parsedAttributeKeys: parsedAttributes ? Object.keys(parsedAttributes) : 'null'
    }, 'No conversation SID found');
    return {
      success: true,
      message: 'Reservation completed but no conversation SID found',
      eventType
    };
  }

  if (!INTELLIGENCE_SERVICE_SID) {
    fastify.log.error('INTELLIGENCE_SERVICE_SID not configured');
    return {
      success: false,
      error: 'INTELLIGENCE_SERVICE_SID not configured'
    };
  }

  if (!CONVERSATION_SERVICE_SID) {
    fastify.log.error('CONVERSATION_SERVICE_SID not configured');
    return {
      success: false,
      error: 'CONVERSATION_SERVICE_SID not configured'
    };
  }

  // Process conversation export immediately (no need to wait like voice recordings)
  try {
    const exportUrl = `https://conversations.twilio.com/v1/Services/${CONVERSATION_SERVICE_SID}/Conversations/${conversationSid}/Export`;

    fastify.log.info({ exportUrl, conversationSid }, 'Calling Conversations Export API');

    const response = await fetch(exportUrl, {
      method: 'POST',
      headers: {
        'Authorization': 'Basic ' + Buffer.from(`${ACCOUNT_SID}:${AUTH_TOKEN}`).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: new URLSearchParams({
        IntelligenceServiceSid: INTELLIGENCE_SERVICE_SID
      })
    });

    if (!response.ok) {
      const errorText = await response.text();
      fastify.log.error({
        conversationSid,
        status: response.status,
        statusText: response.statusText,
        error: errorText
      }, 'Error calling Conversations Export API');
      return {
        success: false,
        error: `Conversations Export API failed: ${response.status}`,
        conversationSid,
        eventType
      };
    }

    const result = await response.json();

    fastify.log.info({
      conversationSid,
      taskSid,
      result
    }, 'Conversation export initiated successfully');

    return {
      success: true,
      message: 'Conversation export initiated',
      conversationSid,
      eventType
    };

  } catch (error) {
    fastify.log.error({
      conversationSid,
      error: error.message
    }, 'Error processing conversation export');
    return {
      success: false,
      error: error.message,
      conversationSid,
      eventType
    };
  }
}
