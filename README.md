# Conversational Intelligence Backend

A Fastify-based backend service that automatically processes voice calls and conversations through Twilio's Conversational Intelligence API. When a TaskRouter reservation completes, the service detects the channel type and processes accordingly:

- **Voice calls**: Fetches the conference recording and schedules it for transcription (5-minute delay to ensure recording is ready)
- **Conversations (WhatsApp, SMS, Chat)**: Immediately exports the conversation to Voice Intelligence

## Table of Contents

- [Architecture](#architecture)
- [How It Works](#how-it-works)
- [Prerequisites](#prerequisites)
- [Configuration](#configuration)
- [Local Development](#local-development)
- [Deployment](#deployment)
  - [Fly.io Deployment](#flyio-deployment)
  - [Other Deployment Options](#other-deployment-options)
- [Event Streams Setup](#event-streams-setup)
- [Making Changes](#making-changes)
- [Troubleshooting](#troubleshooting)

## Architecture

```
┌─────────────────┐     ┌──────────────────┐     ┌─────────────────────────┐
│  Twilio Flex    │────▶│  Event Streams   │────▶│  This Backend Service   │
│  (Call Ends)    │     │  (TaskRouter)    │     │  (Fastify on Fly.io)    │
└─────────────────┘     └──────────────────┘     └───────────┬─────────────┘
                                                             │
                                                             ▼
                                                 ┌─────────────────────────┐
                                                 │  5-minute Job Scheduler │
                                                 └───────────┬─────────────┘
                                                             │
                                                             ▼
                                                 ┌─────────────────────────┐
                                                 │  Twilio Voice           │
                                                 │  Intelligence API       │
                                                 └─────────────────────────┘
```

### Components

| Component | Description |
|-----------|-------------|
| **Fastify Server** | Lightweight Node.js web server handling incoming webhooks |
| **TaskRouter Event Handler** | Processes `reservation.completed` events from Event Streams |
| **Job Scheduler** | In-memory scheduler that delays recording processing by 5 minutes |
| **Voice Intelligence Integration** | Creates transcripts using Twilio's AI-powered transcription service |

## How It Works

1. **Task Ends**: When a Flex agent completes a task (call or conversation), the TaskRouter reservation transitions to `completed`

2. **Event Received**: Twilio Event Streams sends a `reservation.completed` CloudEvent to this service

3. **Queue Filter**: The service checks if the task queue is enabled for processing (configured per account)

4. **Channel Detection**: The service detects the channel type from task attributes (`channelType`, `channel_type`, or `taskChannelUniqueName`)

5. **Channel-Specific Processing**:

   **For Voice Calls (`voice`, `phone`):**
   - Fetches the conference recording SID from the Twilio API
   - Schedules a job to run in 5 minutes (ensuring the recording is fully processed)
   - Creates a transcript using Voice Intelligence API

   **For Conversations (`chat`, `whatsapp`, `sms`, `web`):**
   - Extracts the conversation SID from task attributes
   - Immediately calls the Conversations Export API
   - No delay needed since conversation data is available instantly

6. **Voice Intelligence**: Both channels ultimately create transcripts in Voice Intelligence, providing:
   - Full transcription
   - Speaker diarization (customer vs agent)
   - Sentiment analysis
   - Custom insights based on your Intelligence Service configuration

## Prerequisites

- **Node.js** >= 18
- **Twilio Account** with:
  - TaskRouter Workspace
  - Voice Intelligence Service (get the `GA` SID from Console)
  - Conference recordings enabled on your Flex workflows
- **Twilio Event Streams** configured to send TaskRouter events
- **Fly.io Account** (for deployment) or **ngrok** (for local development)

## Configuration

### Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `ACCOUNT_SID` | Yes | Your Twilio Account SID |
| `AUTH_TOKEN` | Yes | Your Twilio Auth Token |
| `INTELLIGENCE_SERVICE_SID` | Yes | Voice Intelligence Service SID (starts with `GA`) |
| `CONVERSATION_SERVICE_SID` | For conversations | Conversations Service SID (starts with `IS`) - required for WhatsApp/SMS/Chat |
| `DOMAIN_NAME` | No | Your service's public URL (e.g., `https://abc123.ngrok.io` for local dev or your deployed URL). Useful for logging/debugging. |
| `PORT` | No | Server port (default: 3000) |

### Queue Configuration

Edit `config/queues.json` to specify which queues should be processed:

```json
{
  "ACxxxxx_your_account_sid": {
    "enabledQueues": [
      "WQxxxxx_queue_sid_1",
      "WQxxxxx_queue_sid_2"
    ]
  },
  "ACyyyyy_another_account": {
    "enabledQueues": [
      "WQyyyyy_queue_sid"
    ]
  }
}
```

This structure allows you to:
- Support multiple Twilio accounts (staging, production, etc.)
- Enable/disable transcription per queue
- Deploy once and handle multiple environments

## Local Development

1. **Clone and install dependencies**:
   ```bash
   cd conversational-intelligence-backend
   npm install
   ```

2. **Create environment file**:
   ```bash
   cp .env.example .env
   # Edit .env with your credentials
   ```

3. **Configure queues**:
   ```bash
   cp config/queues.example.json config/queues.json
   # Edit with your account and queue SIDs
   ```

4. **Start the development server**:
   ```bash
   npm run dev
   ```

5. **Expose locally with ngrok**:
   ```bash
   ngrok http 3000
   ```

6. **Update your `.env` with the ngrok URL**:
   ```bash
   DOMAIN_NAME=https://abc123.ngrok.io
   ```

7. **Configure Event Streams** to point to your ngrok URL (see [Event Streams Setup](#event-streams-setup))

## Deployment

### Fly.io Deployment

1. **Install Fly CLI**:
   ```bash
   brew install flyctl
   fly auth login
   ```

2. **Set secrets**:
   ```bash
   fly secrets set \
     ACCOUNT_SID=ACxxxxx \
     AUTH_TOKEN=xxxxx \
     INTELLIGENCE_SERVICE_SID=GAxxxxx \
     CONVERSATION_SERVICE_SID=ISxxxxx
   ```

3. **Deploy**:
   ```bash
   fly deploy
   ```

4. **Verify deployment**:
   ```bash
   curl https://your-app-name.fly.dev/health
   # Should return: {"status":"ok"}
   ```

### Scaling

The `fly.toml` is configured with:
- Minimum 2 machines running
- Auto-start/stop based on traffic
- Health checks on `/health` endpoint

To manually adjust scaling:
```bash
fly scale count 2 --max 5
```

### Other Deployment Options

This service is a standard Node.js application with a Dockerfile, so it can be deployed to any container platform or cloud provider.

#### AWS (ECS, App Runner, or Lambda)

- **ECS/Fargate**: Use the provided Dockerfile. Set environment variables in your task definition. Configure an Application Load Balancer for HTTPS.
- **App Runner**: Connect your repository directly. App Runner auto-builds from Dockerfile and handles scaling.
- **Lambda**: Would require refactoring to use a Lambda-compatible framework (e.g., `@fastify/aws-lambda`). Not recommended due to the 5-minute scheduled jobs.

#### Google Cloud (Cloud Run)

- Deploy directly from Dockerfile
- Set environment variables via `gcloud run deploy --set-env-vars`
- Cloud Run scales to zero by default - ensure `min-instances=1` to avoid cold starts affecting scheduled jobs

#### Azure (Container Apps, App Service)

- **Container Apps**: Similar to Fly.io - deploy the Docker image, configure environment variables and scaling rules
- **App Service**: Supports Docker containers, configure via Azure Portal or CLI

#### Kubernetes

Deploy as a standard Deployment with:
- ConfigMap or Secrets for environment variables
- A mounted volume or ConfigMap for `config/queues.json`
- Service + Ingress for external access
- Consider using a proper job queue (Redis/Bull) instead of in-memory scheduling for multi-replica deployments

#### Heroku

- Add a `Procfile`: `web: node src/server.js`
- Set config vars via `heroku config:set`
- Note: Heroku dynos restart daily, which would clear scheduled jobs

#### Railway / Render

- Connect your Git repository
- Both auto-detect Dockerfile
- Set environment variables in their dashboards

#### Important Considerations for Other Providers

| Consideration | Why It Matters |
|--------------|----------------|
| **In-memory scheduler** | Scheduled jobs are lost on restart/redeploy. For production, consider using Redis + Bull queue or a database-backed scheduler |
| **Single instance** | The current scheduler assumes a single instance. Multiple replicas would process the same recordings multiple times |
| **Health checks** | Configure your provider to check `/health` endpoint |
| **HTTPS** | Event Streams requires HTTPS endpoints. Ensure your provider terminates TLS |
| **Cold starts** | Serverless platforms with cold starts may timeout on Event Streams delivery. Use minimum instances |
| **DOMAIN_NAME** | Set this environment variable to your service's public URL for logging and debugging purposes |

## Event Streams Setup

Twilio Event Streams delivers real-time events via webhooks. You need to configure it to send TaskRouter events to this service.

### Step 1: Create a Sink

A Sink is the destination for your events (this backend service).

```bash
twilio api:events:v1:sinks:create \
  --description "Conversational Intelligence Backend" \
  --sink-configuration '{"destination":"https://your-app.fly.dev/taskrouter-event-handler","method":"POST","batch_events":false}' \
  --sink-type webhook
```

Save the returned Sink SID (starts with `DG`).

### Step 2: Create a Subscription

A Subscription defines which events to send to the Sink.

```bash
twilio api:events:v1:subscriptions:create \
  --description "TaskRouter Reservation Events" \
  --sink-sid DGxxxxx \
  --types '{"type":"com.twilio.taskrouter.reservation.completed","schema_version":1}'
```

### Step 3: Verify Setup

1. Make a test call through Flex
2. Complete the call
3. Check your service logs:
   ```bash
   fly logs
   ```

You should see:
- "TaskRouter Event Received"
- "Reservation completed event detected"
- "Recording processing scheduled"

### Event Streams Concepts

| Concept | Description |
|---------|-------------|
| **Sink** | A destination endpoint where events are delivered (webhook, Kinesis, Segment) |
| **Subscription** | Links event types to a Sink - defines what events go where |
| **Event Type** | The specific event to subscribe to (e.g., `com.twilio.taskrouter.reservation.completed`) |
| **CloudEvents** | Events are delivered in CloudEvents format with metadata wrapper |

### Available TaskRouter Event Types

| Event Type | When It Fires |
|------------|---------------|
| `com.twilio.taskrouter.task.created` | New task enters the system |
| `com.twilio.taskrouter.reservation.created` | Task offered to a worker |
| `com.twilio.taskrouter.reservation.accepted` | Worker accepts the task |
| `com.twilio.taskrouter.reservation.completed` | Task/call completed |
| `com.twilio.taskrouter.reservation.rejected` | Worker rejects the task |
| `com.twilio.taskrouter.reservation.timeout` | Reservation times out |

This service uses `reservation.completed` because:
- The call has ended
- Conference recording is available
- Task attributes contain conference details

## Making Changes

### Adding a New Queue

1. Edit `config/queues.json`:
   ```json
   {
     "ACxxxxx": {
       "enabledQueues": [
         "WQexisting",
         "WQnew_queue_sid"
       ]
     }
   }
   ```

2. Redeploy:
   ```bash
   fly deploy
   ```

### Changing the Processing Delay

Edit `src/routes/taskrouter-event.js`:

```javascript
// Change from 5 minutes to 10 minutes
const delayMs = 10 * 60 * 1000;
```

### Adding New Event Types

1. Update Event Streams subscription:
   ```bash
   twilio api:events:v1:subscriptions:update \
     --sid DFxxxxx \
     --types '{"type":"com.twilio.taskrouter.reservation.completed","schema_version":1},{"type":"com.twilio.taskrouter.reservation.accepted","schema_version":1}'
   ```

2. Add handler in `src/routes/taskrouter-event.js`:
   ```javascript
   const isReservationAccepted = eventType === 'com.twilio.taskrouter.reservation.accepted';

   if (isReservationAccepted) {
     // Handle accepted event
   }
   ```

### Project Structure

```
conversational-intelligence-backend/
├── config/
│   ├── queues.json           # Queue configuration (gitignored)
│   └── queues.example.json   # Example configuration
├── src/
│   ├── server.js             # Application entry point
│   ├── plugins/
│   │   ├── config.js         # Environment configuration
│   │   ├── twilio.js         # Twilio client setup
│   │   └── scheduler.js      # Job scheduler for delayed processing
│   └── routes/
│       └── taskrouter-event.js   # Event handler
├── .env                      # Local environment (gitignored)
├── .env.example              # Example environment file
├── .gitignore
├── Dockerfile
├── fly.toml                  # Fly.io configuration
├── package.json
└── README.md
```

## Troubleshooting

### "Queue not enabled for transcription"

The task queue SID is not in your `config/queues.json`. Add it and redeploy.

### "No conference SID found"

The task attributes don't contain conference information. Ensure your Flex workflow is configured to create conference calls and store the SID in task attributes.

### "No recording found for conference"

Either:
- Conference recording is not enabled in your workflow
- The recording hasn't finished processing yet (the 5-minute delay should handle this)

### Health check failing on deploy

Check the logs for startup errors:
```bash
fly logs
```

Common causes:
- Missing environment variables/secrets
- Invalid `queues.json` format

### "CONVERSATION_SERVICE_SID not configured"

You're processing a conversation channel (WhatsApp, SMS, Chat) but haven't set the `CONVERSATION_SERVICE_SID` environment variable. Get your Conversations Service SID from the Twilio Console (starts with `IS`).

### "No conversation SID found"

The task attributes don't contain a conversation SID. Ensure your Flex integration is properly configured to include the `conversationSid` in task attributes.

### Viewing scheduled jobs

The scheduler runs in-memory. To see pending jobs, add a debug endpoint or check logs for "Scheduling job" messages.

## License

Internal use only.
