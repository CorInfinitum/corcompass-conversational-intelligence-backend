import fp from 'fastify-plugin';

async function schedulerPlugin(fastify) {
  const pendingJobs = new Map();

  const scheduler = {
    schedule(jobData, delayMs) {
      const jobId = `${jobData.type}-${jobData.recordingSid}-${Date.now()}`;

      fastify.log.info({
        jobId,
        type: jobData.type,
        recordingSid: jobData.recordingSid,
        delayMs,
        executeAt: new Date(Date.now() + delayMs).toISOString()
      }, 'Scheduling job');

      const timeoutId = setTimeout(async () => {
        fastify.log.info({ jobId, type: jobData.type }, 'Executing scheduled job');

        try {
          await processVoiceRecording(fastify, jobData);
          pendingJobs.delete(jobId);
        } catch (error) {
          fastify.log.error({
            jobId,
            error: error.message
          }, 'Error executing scheduled job');
          pendingJobs.delete(jobId);
        }
      }, delayMs);

      pendingJobs.set(jobId, { timeoutId, jobData });

      return jobId;
    },

    cancel(jobId) {
      const job = pendingJobs.get(jobId);
      if (job) {
        clearTimeout(job.timeoutId);
        pendingJobs.delete(jobId);
        fastify.log.info({ jobId }, 'Job cancelled');
        return true;
      }
      return false;
    },

    getPendingJobs() {
      return Array.from(pendingJobs.entries()).map(([id, job]) => ({
        id,
        ...job.jobData
      }));
    }
  };

  fastify.decorate('scheduler', scheduler);

  // Clean up pending jobs on shutdown
  fastify.addHook('onClose', async () => {
    fastify.log.info({ pendingCount: pendingJobs.size }, 'Clearing pending jobs on shutdown');
    for (const [jobId, job] of pendingJobs) {
      clearTimeout(job.timeoutId);
    }
    pendingJobs.clear();
  });

  fastify.log.info('Scheduler initialized');
}

async function processVoiceRecording(fastify, jobData) {
  const { twilioClient, config } = fastify;
  const { recordingSid, conferenceSid, taskSid } = jobData;
  const { INTELLIGENCE_SERVICE_SID } = config;

  fastify.log.info({
    recordingSid,
    conferenceSid,
    taskSid
  }, 'Processing voice recording for Voice Intelligence');

  if (!INTELLIGENCE_SERVICE_SID) {
    fastify.log.error('INTELLIGENCE_SERVICE_SID not configured');
    return;
  }

  try {
    // Get the recording to verify it's completed
    const recording = await twilioClient.recordings(recordingSid).fetch();

    fastify.log.info({
      recordingSid,
      status: recording.status,
      duration: recording.duration
    }, 'Recording status');

    if (recording.status !== 'completed') {
      fastify.log.warn({
        recordingSid,
        status: recording.status
      }, 'Recording not yet completed, skipping');
      return;
    }

    // Create a transcript using Voice Intelligence
    const transcript = await twilioClient.intelligence.v2
      .transcripts
      .create({
        serviceSid: INTELLIGENCE_SERVICE_SID,
        channel: {
          media_properties: {
            source_sid: recordingSid
          }
        }
      });

    fastify.log.info({
      transcriptSid: transcript.sid,
      recordingSid,
      status: transcript.status
    }, 'Voice Intelligence transcript created');

  } catch (error) {
    fastify.log.error({
      recordingSid,
      error: error.message,
      code: error.code,
      status: error.status
    }, 'Error processing voice recording');
    throw error;
  }
}

export default fp(schedulerPlugin, {
  name: 'scheduler',
  dependencies: ['config', 'twilio']
});
