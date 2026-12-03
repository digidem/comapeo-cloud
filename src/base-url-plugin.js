import createFastifyPlugin from 'fastify-plugin'

/** @import { FastifyPluginAsync } from 'fastify' */

/** @type {FastifyPluginAsync} */
const baseUrlPlugin = async (fastify) => {
  const { prefix } = fastify
  fastify.decorateRequest('baseUrl', {
    getter() {
      return new URL(prefix, `${this.protocol}://${this.host}`)
    },
  })
}

export default createFastifyPlugin(baseUrlPlugin, { name: 'baseUrl' })
