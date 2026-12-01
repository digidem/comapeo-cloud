import { MapeoManager } from '@comapeo/core'
import createFastifyPlugin from 'fastify-plugin'
import createFastifyV4 from 'fastify-v4'

/** @import { FastifyPluginAsync } from 'fastify' */

/**
 * @typedef {Omit<ConstructorParameters<typeof MapeoManager>[0], 'fastify'>} ComapeoPluginOptions
 */

/** @type {FastifyPluginAsync<ComapeoPluginOptions>} */
const comapeoPlugin = async (fastify, opts) => {
  // Core's blob, icon and map servers need Fastify 4, so they get their own
  // instance on loopback; routes.js proxies what clients need.
  const coreFastify = createFastifyV4({
    logger: /** @type {any} */ (fastify.log.child({ name: 'core-media' })),
  })
  const comapeo = new MapeoManager({ ...opts, fastify: coreFastify })
  fastify.addHook('onClose', async () => {
    await coreFastify.close()
    await comapeo.close()
  })
  await coreFastify.listen({ host: '127.0.0.1', port: 0 })
  fastify.decorate('comapeo', comapeo)
}

export default createFastifyPlugin(comapeoPlugin, { name: 'comapeo' })
