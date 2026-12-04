import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

import { responseSchemas } from '../src/response-schemas.js'

const BASELINE_URL = new URL(
  './fixtures/response-fields-1.0.json',
  import.meta.url,
)

test('a response field promised since 1.0.0 has not been removed or changed', () => {
  /** @type {Record<string, Record<string, string>>} */
  const baseline = JSON.parse(fs.readFileSync(BASELINE_URL, 'utf8'))
  /** @type {Record<string, object | undefined>} */
  const schemas = responseSchemas

  /** @type {string[]} */
  const broken = []
  for (const [name, promisedFields] of Object.entries(baseline)) {
    const fields = listFields(schemas[name] ?? {})
    for (const [path, promised] of Object.entries(promisedFields)) {
      // A field that becomes required is a change too: the serialiser throws
      // on a stored document that lacks it
      if (fields[path] !== promised) {
        broken.push(`${name}: ${path} was "${promised}", is "${fields[path]}"`)
      }
    }
  }

  assert.deepEqual(
    broken,
    [],
    'These are breaking changes under docs/versioning.md, so the server has to keep returning the old shape',
  )
})

/**
 * Flattens a JSON schema to `{ 'a.b[]': 'string, required' }`. Enum and const
 * values are left out, so a new enum value counts as an addition.
 *
 * @param {any} schema
 * @param {string} [path]
 * @param {boolean} [required]
 * @param {Record<string, string>} [fields]
 * @returns {Record<string, string>}
 */
function listFields(schema, path = '', required = false, fields = {}) {
  /** @type {any[]} */
  const variants = schema.anyOf || schema.oneOf || []
  if (path) fields[path] = describe(schema) + (required ? ', required' : '')

  const prefix = path ? path + '.' : ''
  for (const [key, property] of Object.entries(schema.properties ?? {})) {
    const isRequired = schema.required?.includes(key)
    listFields(property, prefix + key, isRequired, fields)
  }
  if (typeof schema.additionalProperties === 'object') {
    listFields(schema.additionalProperties, prefix + '*', false, fields)
  }
  for (const [i, item] of [schema.items ?? []].flat().entries()) {
    const index = Array.isArray(schema.items) ? i : ''
    listFields(item, `${path}[${index}]`, false, fields)
  }
  for (const [i, variant] of variants.entries()) {
    // Named by type so that reordering the variants changes nothing
    let key = `${path}|${describe(variant)}`
    if (key in fields) key += i
    listFields(variant, key, false, fields)
  }
  return fields
}

/**
 * @param {any} schema
 * @returns {string}
 */
function describe(schema) {
  /** @type {any[] | undefined} */
  const variants = schema.anyOf || schema.oneOf
  if (variants) return `one of (${variants.map(describe).sort().join(', ')})`
  const type = [schema.type].flat().join(' or ')
  return schema.format ? `${type} (${schema.format})` : type
}
