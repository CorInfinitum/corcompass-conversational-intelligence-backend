import Fastify from 'fastify';
import configPlugin from './plugins/config.js';
import twilioPlugin from './plugins/twilio.js';
import schedulerPlugin from './plugins/scheduler.js';
import taskrouterEventRoutes from './routes/taskrouter-event.js';

const fastify = Fastify({
  logger: {
    level: 'info',
    transport: {
      target: 'pino-pretty',
      options: {
        translateTime: 'HH:MM:ss Z',
        ignore: 'pid,hostname'
      }
    }
  }
});

// Register plugins
await fastify.register(configPlugin);
await fastify.register(twilioPlugin);
await fastify.register(schedulerPlugin);

// Register routes
await fastify.register(taskrouterEventRoutes);

// Health check endpoint
fastify.get('/health', async () => {
  return { status: 'ok' };
});

// Start server
const start = async () => {
  try {
    const port = fastify.config.PORT;
    await fastify.listen({ port, host: '0.0.0.0' });
    fastify.log.info(`Server listening on port ${port}`);
    fastify.log.info('Available endpoints:');
    fastify.log.info('  GET  /health');
    fastify.log.info('  POST /taskrouter-event-handler');
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
};

start();
