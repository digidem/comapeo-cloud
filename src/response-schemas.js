import { dereferencedDocSchemas as core } from '@comapeo/core/schema.js'

/** @import { Field, Observation, Preset, Track } from '@comapeo/core/schema.js' */
/** @typedef {{ properties: Record<string, unknown>, required?: readonly string[] }} ObjectSchema */
/** @typedef {{ docId: string, versionId: string, url: string }} UrlRef */
/** @typedef {{ createdBy?: string, updatedBy?: string }} AuthorFields */
/**
 * @typedef {object} ResponseDocs
 * @prop {Omit<Observation, 'attachments' | 'presetRef'> & AuthorFields & { attachments: Array<{ url: string }>, presetRef?: UrlRef }} observation
 * @prop {Omit<Track, 'observationRefs' | 'presetRef'> & AuthorFields & { observationRefs: UrlRef[], presetRef?: UrlRef }} track
 * @prop {Omit<Preset, 'fieldRefs' | 'iconRef'> & AuthorFields & { fieldRefs: UrlRef[], iconRef?: UrlRef }} preset
 * @prop {Field & AuthorFields} field
 */

const string = { type: 'string' }
// Core's DataType adds these to every doc it returns; they are not in its schemas
const authorFields = { createdBy: string, updatedBy: string }

// Anything not in a schema is left out of the response, so these have to
// describe what the handlers in routes.js return.
export const responseSchemas = {
  observation: withProperties(core.observation, {
    ...authorFields,
    attachments: {
      type: 'array',
      items: { type: 'object', properties: { url: string } },
    },
    presetRef: withUrl(core.observation.properties.presetRef),
  }),
  track: withProperties(core.track, {
    ...authorFields,
    observationRefs: withUrlInItems(core.track.properties.observationRefs),
    presetRef: withUrl(core.track.properties.presetRef),
  }),
  preset: withProperties(core.preset, {
    ...authorFields,
    fieldRefs: withUrlInItems(core.preset.properties.fieldRefs),
    iconRef: withUrl(core.preset.properties.iconRef),
  }),
  field: withProperties(core.field, authorFields),
}

/**
 * @param {ObjectSchema} schema
 * @param {Record<string, unknown>} properties
 */
function withProperties(schema, properties) {
  return { ...schema, properties: { ...schema.properties, ...properties } }
}

/** @param {ObjectSchema} refSchema */
function withUrl(refSchema) {
  return {
    ...withProperties(refSchema, { url: string }),
    required: [...(refSchema.required ?? []), 'url'],
  }
}

/** @param {{ items: ObjectSchema }} arraySchema */
function withUrlInItems(arraySchema) {
  return { ...arraySchema, items: withUrl(arraySchema.items) }
}
