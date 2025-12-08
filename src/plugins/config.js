import fp from 'fastify-plugin';
import fastifyEnv from '@fastify/env';

const schema = {
  type: 'object',
  required: ['ACCOUNT_SID', 'AUTH_TOKEN', 'INTELLIGENCE_SERVICE_SID'],
  properties: {
    ACCOUNT_SID: { type: 'string' },
    AUTH_TOKEN: { type: 'string' },
    INTELLIGENCE_SERVICE_SID: { type: 'string' },
    CONVERSATION_SERVICE_SID: { type: 'string', default: '' },
    PORT: { type: 'number', default: 3000 }
  }
};

async function configPlugin(fastify) {
  await fastify.register(fastifyEnv, {
    confKey: 'config',
    schema,
    dotenv: true
  });

  fastify.log.info('Configuration loaded');
}

export default fp(configPlugin, {
  name: 'config'
});
