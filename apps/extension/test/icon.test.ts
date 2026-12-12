import test from 'node:test'
import assert from 'node:assert/strict'
import { colorFor, letters } from '../src/icon-model.ts'

test('按字素取名称，域名大小写不改变颜色', () => {
  assert.deepEqual(
    ['GitHub', '知乎', 'X', '👩🏽‍💻开发', 'e\u0301ab'].map(letters),
    ['Gi', '知乎', 'X', '👩🏽‍💻开', 'e\u0301a'],
  )
  assert.equal(colorFor('EXAMPLE.com'), colorFor('example.com'))
})
