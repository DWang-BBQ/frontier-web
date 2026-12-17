import assert from 'node:assert/strict'
import {test} from 'node:test'
import {exampleAnswer, history, lastDecision, parseMR, recommendation, sample, sampleReport} from '../src/review/model.ts'

test('MR form accepts nested projects and ignores tab parameters',()=>{
  const url='https://codehub.example.test/org/project/repo/merge_requests/331'
  assert.deepEqual(parseMR(' '+url+'?tab=changes '),{host:'codehub.example.test',project:'org/project/repo',iid:331})
  assert.deepEqual(parseMR(url+'/diffs'),{host:'codehub.example.test',project:'org/project/repo',iid:331})
  assert.equal(parseMR(url+'x'),null)
  assert.equal(parseMR(url+'/unknown'),null)
  assert.equal(parseMR(url.replace('/org','/../org')),null)
  assert.equal(parseMR(url.replace('https','file')),null)
})

test('an approval is only shown for a current, complete review',()=>{
  const approved={...sample,recommendation:'APPROVE'}
  assert.equal(recommendation(approved),'建议通过')
  for(const status of ['partial','running','failed','cancelled'])
    assert.notEqual(recommendation({...approved,status}),'建议通过')
  assert.notEqual(recommendation({...approved,stale:true}),'建议通过')
  assert.notEqual(recommendation({...approved,recommendation:'INCOMPLETE'}),'建议通过')
  assert.equal(recommendation({...approved,status:'failed'}),'')
})

test('independent issue discussions and dispositions do not change the raw findings',()=>{
  const [a,b]=sampleReport.issues
  const actions=[{issue:a.id,value:'pending'},{issue:a.id,mode:'ask',answer:exampleAnswer(a,'ask','修改前后行为')},
    {issue:b.id,mode:'plan',answer:exampleAnswer(b,'plan','修复')},{issue:a.id,value:'accepted'}]
  assert.equal(lastDecision(actions,b.id),undefined)
  assert.equal(lastDecision(actions,a.id).value,'accepted')
  assert.equal(history(actions,a.id).length,1)
  assert.match(history(actions,a.id)[0].answer,/修改前[\s\S]*当前 MR/)
  assert.match(history(actions,b.id)[0].answer,/修复后预期[\s\S]*UT 验证/)
  assert.equal(sampleReport.behaviors.length,3)
  assert.equal(sampleReport.actions.length,0)
})
