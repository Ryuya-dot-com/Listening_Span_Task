'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const bank = require('./docs/stimuli.js');
const {plan, calibration, scoreRecall, scores, tables, timing, threshold} = require('./docs/task.js');
const {workbook} = require('./docs/excel.js');

test('all English items have unique, complete 24 kHz mono FLAC assets', () => {
  const items = Object.values(bank).flat();
  assert.equal(new Set(items.map(item => item.sentence)).size,122);
  assert.equal(bank.main.filter(item => item.is_plausible).length,50);
  const text = fs.readFileSync(__dirname + '/docs/audio/clips.js','utf8');
  const clips = vm.runInNewContext(text + '\nclips');
  assert.deepEqual(Object.keys(clips).sort(), ['check', ...items.map(item => item.id)].sort());
  for (const clip of Object.values(clips)) {
    const buf = Buffer.from(clip, 'base64');
    assert.equal(buf.toString('ascii', 0, 4),'fLaC');
    assert.equal(buf.readUInt32BE(18) >>> 12,24000);
    assert.equal((buf[20] >> 1) & 7,0);
    assert.ok(buf.readUInt32BE(22)>24000);
  }
});

test('practice order, independent targets, set lengths and timings', () => {
  assert.deepEqual(plan('judgment',bank)[0].map(s=>s.is_plausible),[1,1,1,1,1,1,1,0,0,0,0,0,0,0,0]);
  const practice = plan('combined',bank);
  assert.deepEqual(practice.map(b=>b.length), [2,2,3]);
  assert.deepEqual(practice.flat().map(i=>i.id), bank.combined.map(i=>i.id));
  const main = plan('main',bank);
  assert.deepEqual(main.map(b=>b.length).sort(),[3,3,3,4,4,4,5,5,5,6,6,6,7,7,7]);
  assert.equal(new Set(main.flat().map(i=>i.sentence)).size,75);
  for (const item of [...practice,...main].flat()) assert.match(item.letter,/^[FHJKLNPQRSTY]$/);
  assert.deepEqual(timing,{first:2000,fixation:500,letter:800,feedback:500,afterRecall:1000});
});

test('only first-stage RTs including errors, population SD, rounding and limits', () => {
  const sample = Array.from({length:15},(_,i)=>({stage:'judgment',response:Number(i<14),rt_ms:1000+i*100}));
  const stats = calibration([...sample,{stage:'combined',rt_ms:18000}]);
  assert.deepEqual(stats,{deadline_ms:2780,practice_rt_mean_ms:1700,practice_rt_sd_ms:432,practice_trials:15});
  for (const [rt_ms,expected] of [[320,1500],[8000,5000]]) {
    assert.equal(calibration(sample.map(s=>({...s,rt_ms}))).deadline_ms,expected);
  }
});

test('positional scoring, empty answers, repeated letters and unweighted set mean', () => {
  const partial = scoreRecall(['F','H','F'],['F','','F']);
  assert.deepEqual(partial,{target:'F H F',recall_answers:'F  F',recall_partial:2/3,recall_absolute:0});
  const log = [{phase:'practice',response:0},{phase:'practice_recall',recall_partial:0},
    ...[1,1,1,1,0].map(response=>({phase:'main',response,speed_error:1-response})),
    {phase:'recall',set_size:3,...partial},
    {phase:'recall',set_size:7,recall_partial:1,recall_absolute:1}];
  const m = scores(log);
  assert.equal(m.processing_accuracy, threshold);
  assert.ok(Math.abs(m.partial_credit_unit_mean - 5/6)<1e-12);
  assert.equal(m.partial_credit_load_total_correct,9);
  assert.equal(m.partial_credit_load_proportion,.9);
  assert.equal(m.absolute_set_count,1);
  assert.equal(m.absolute_item_total,7);
  assert.equal(m.max_span_perfect,7);
  assert.equal(scores(log.slice(0,-1)).max_span_perfect,0);
  const sheets = tables(log,{pid:'0001',participant_name:'テスト'}, {}, m, new Date());
  assert.deepEqual(Object.keys(sheets),['trial_log','summary','set_stats']);
  assert.equal(sheets.trial_log[1][2],'0001');
  assert.deepEqual(sheets.set_stats.slice(1),[[3,1,2/3,0],[7,1,1,1]]);
  assert.ok(workbook(sheets).size>0);
});
