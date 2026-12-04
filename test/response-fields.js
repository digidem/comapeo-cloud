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

  assert.deepEqual(Object.keys(responseSchemas), Object.keys(baseline))

  /** @type {string[]} */
  const broken = []
  for (const [name, schema] of Object.entries(responseSchemas)) {
    const fields = listFields(schema)
    for (const [path, promised] of Object.entries(baseline[name] ?? {})) {
      const actual = fields[path]
      // A field that becomes required is not a breaking change for a reader
      if (actual !== promised && actual !== promised + ', required') {
        broken.push(`${name}: ${path} was "${promised}", is "${actual}"`)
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
 * Flattens a JSON schema to `{ 'a.b[]': 'string, required' }`.
 *
 * @param {any} schema
 * @param {string} [path]
 * @param {boolean} [required]
 * @param {Record<string, string>} [fields]
 * @returns {Record<string, string>}
 */
function listFields(schema, path = '', required = false, fields = {}) {
  const variants = schema.anyOf || schema.oneOf
  const type = variants ? 'one of' : [schema.type].flat().join(' or ')
  if (path) fields[path] = type + (required ? ', required' : '')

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
  for (const [i, variant] of (variants ?? []).entries()) {
    listFields(variant, `${path}|${i}`, false, fields)
  }
  return fields
}
