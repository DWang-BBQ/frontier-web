import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildDesignPayload,
  convertUnitValue,
  copyResultToModeA,
  createBaseDraft,
  draftFromRecord,
  editDesignDraft,
  evaluateFilterAtOmega,
  FVTOOL_PRESETS,
  suggestedDesignName,
} from '../src/fvtool/types.ts'

test('FVTool quick-start names follow edited specifications and respect custom names', () => {
  const draft = createBaseDraft()
  draft.name = suggestedDesignName(draft)
  const adjusted = editDesignDraft(draft, { astopDb: '52', edges: { ...draft.edges, fpass: '130' } })
  assert.equal(adjusted.name, 'FIR 低通 · 130/155 MHz · 52 dB')
  const custom = editDesignDraft(adjusted, { name: '接收通道' })
  assert.equal(editDesignDraft(custom, { astopDb: '60' }).name, custom.name)
})

test('recent FVTool designs reopen with the same editable specifications', () => {
  for (const preset of FVTOOL_PRESETS) {
    const draft = { ...createBaseDraft(), ...preset.draft }
    const request = buildDesignPayload(draft, 'original')
    const filter = {
      structure: request.structure, coefficient_type: request.coefficient_type,
      fs_hz: request.fs_hz, taps: request.taps ?? 43, order: request.total_order ?? 5,
    }
    const restored = draftFromRecord({ name: draft.name, request, filter })
    assert.deepEqual(buildDesignPayload(restored, 'original'), request, preset.id)
  }
})

test('recent FVTool designs retain physical frequencies, odd-only search and absent optional targets', () => {
  const draft = { ...createBaseDraft(), fsValue: '368640', fsUnit: 'kHz', apassDb: '', oddTapsOnly: true }
  draft.edges.fpass = '135000'
  draft.edges.fstop = '155000'
  const request = buildDesignPayload(draft, 'baseband')
  const restored = draftFromRecord({
    name: draft.name, request, filter: { structure: 'fir', coefficient_type: 'real', fs_hz: request.fs_hz, taps: 43 },
  })
  assert.equal(restored.edges.fpass, '135')
  assert.equal(restored.apassDb, '')
  assert.deepEqual(buildDesignPayload(restored, 'baseband'), request)
})

test('FVTool payload builder converts units to Hz and never leaks hidden fields', () => {
  const draft = createBaseDraft()
  draft.mode = 'A'
  draft.fixedOrderStrategy = 'manual'
  draft.structure = 'fir'
  draft.method = 'equiripple'
  draft.fsUnit = 'MHz'
  draft.fsValue = '368.64'
  draft.edges.fpass = '90'
  draft.edges.fstop = '110'
  draft.taps = '65'
  draft.wStopOverWPass = '5.7564'

  const payloadA = buildDesignPayload(draft, 'req-a1')
  assert.equal(payloadA.fs_hz, 368.64e6)
  assert.deepEqual(payloadA.edges_hz, { fpass: 90e6, fstop: 110e6 })
  assert.equal(payloadA.taps, 65)
  assert.equal(payloadA.algorithm_options.fixed_order_strategy, 'manual')
  assert.equal(payloadA.algorithm_options.w_stop_over_w_pass, 5.7564)
  assert.equal('total_order' in payloadA, false)
  assert.equal('search_options' in payloadA, false)
  assert.equal('window' in payloadA.algorithm_options, false)

  // Constrain Astop omits manual weight and forwards constrain_astop strategy
  draft.fixedOrderStrategy = 'constrain_astop'
  const payloadAst = buildDesignPayload(draft, 'req-a2')
  assert.equal(payloadAst.algorithm_options.fixed_order_strategy, 'constrain_astop')
  assert.equal('w_stop_over_w_pass' in payloadAst.algorithm_options, false)

  // Switch to Mode B: taps must not leak, search_options must be present
  draft.mode = 'B'
  draft.oddTapsOnly = true
  draft.minTaps = '3'
  draft.maxTaps = '21'
  const payloadB = buildDesignPayload(draft, 'req-b1')
  assert.equal('taps' in payloadB, false)
  assert.deepEqual(payloadB.search_options.allowed_taps, [3, 5, 7, 9, 11, 13, 15, 17, 19, 21])
})

test('FVTool unit conversion preserves exact physical frequency', () => {
  assert.equal(Number(convertUnitValue('368.64', 'MHz', 'kHz')), 368640)
  assert.equal(Number(convertUnitValue('368640', 'kHz', 'MHz')), 368.64)
  assert.equal(Number(convertUnitValue('0.36864', 'GHz', 'MHz')), 368.64)
})

test('FVTool copyResultToModeA preserves resolved taps/weights and IIR critical frequencies', () => {
  const draft = createBaseDraft()
  draft.mode = 'B'
  const firRec = {
    filter: { structure: 'fir', taps: 52, order: 51 },
    resolved_params: { mode: 'B', w_stop_over_w_pass: 5.7564 },
  }
  const copiedFir = copyResultToModeA(draft, firRec)
  assert.equal(copiedFir.mode, 'A')
  assert.equal(copiedFir.taps, '52')
  assert.equal(copiedFir.wStopOverWPass, '5.7564')

  const iirDraft = { ...draft, structure: 'iir', method: 'butterworth' }
  const iirRec = {
    filter: { structure: 'iir', order: 6, sos_sections: 3 },
    resolved_params: { mode: 'B', critical_frequencies_hz: [22.5e6] },
  }
  const copiedIir = copyResultToModeA(iirDraft, iirRec)
  assert.equal(copiedIir.mode, 'A')
  assert.equal(copiedIir.totalOrder, '6')
  assert.deepEqual(copiedIir.criticalFreqsOverride, [22.5e6])
})

test('FVTool local double-precision evaluator matches exact pure delay and complex pole 0.5j', () => {
  // 2-sample pure delay: b = [0, 0, 1]
  const delayFlt = {
    structure: 'fir',
    coefficient_type: 'real',
    fs_hz: 100e6,
    z_power_order: 'ascending_negative',
    taps: 3,
    order: 2,
    b_real: [0, 0, 1],
    b_imag: [0, 0, 0],
  }
  const evD = evaluateFilterAtOmega(delayFlt, Math.PI / 3)
  assert.ok(Math.abs(evD.magLinear - 1) < 1e-12)
  assert.ok(Math.abs(evD.gdSamples - 2.0) < 1e-12)

  // Complex 1st-order pole at +0.5j: H(z) = 1 / (1 - 0.5j z^-1)
  const poleFlt = {
    structure: 'iir',
    coefficient_type: 'complex',
    fs_hz: 100e6,
    z_power_order: 'ascending_negative',
    sos_sections: 1,
    order: 1,
    gain_real: 1,
    gain_imag: 0,
    sections: [
      {
        section: 1,
        b0_re: 1, b0_im: 0, b1_re: 0, b1_im: 0, b2_re: 0, b2_im: 0,
        a0_re: 1, a0_im: 0, a1_re: 0, a1_im: -0.5, a2_re: 0, a2_im: 0,
      },
    ],
  }
  const evPos = evaluateFilterAtOmega(poleFlt, Math.PI / 2)
  const evNeg = evaluateFilterAtOmega(poleFlt, -Math.PI / 2)
  assert.ok(Math.abs(evPos.magLinear - 2.0) < 1e-12)
  assert.ok(Math.abs(evNeg.magLinear - 2 / 3) < 1e-12)
})
