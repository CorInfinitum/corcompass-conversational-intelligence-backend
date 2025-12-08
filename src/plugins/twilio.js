import fp from 'fastify-plugin';
import Twilio from 'twilio';

async function twilioPlugin(fastify) {
  const { ACCOUNT_SID, AUTH_TOKEN } = fastify.config;

  if (!ACCOUNT_SID || !AUTH_TOKEN) {
    throw new Error('ACCOUNT_SID and AUTH_TOKEN must be configured');
  }

  const client = Twilio(ACCOUNT_SID, AUTH_TOKEN);

  fastify.decorate('twilioClient', client);

  fastify.log.info('Twilio client initialized');
}

export default fp(twilioPlugin, {
  name: 'twilio',
  dependencies: ['config']
});
