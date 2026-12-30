const test=require('node:test');
const assert=require('node:assert/strict');
const D=require('../../src/scripts/body-data.js');
function storage(entries) { return {getItem:k=>Object.hasOwn(entries,k)?JSON.stringify(entries[k]):null}; }
const today=new Date(2026,2,15,12);
test('deduplicates sessions and sets and excludes warmups and coarse gym targets',()=>{
 const log=[{exId:'p',set:1,reps:8,muscles:['Chest']},{exId:'p',set:1,reps:8,muscles:['Chest']},{exId:'w',set:1,reps:5,isWarmup:true}];
 const live={source:'live',sessionId:'a',log};
 const gym={source:'gym',dayIndex:0,log:[{id:'0:0',reps:8,muscles:['Chest','Back']},{id:'0:1',reps:8,muscles:['Chest'],muscleScope:'exercise'}]};
 const state=D.summarize(storage({'nexus_workout_2026-03-15':{data:{...live,sessions:[live,gym]}}}),today,7);
 assert.equal(state.sessions.length,2);
 assert.equal(state.sets.Chest,2);
 assert.equal(state.sets.Back,0);
 assert.equal(state.unclassified,1);
 assert.equal(state.daily.at(-1).sets,3);
});
test('only today’s explicit soreness is displayed, including zero',()=>{
 const state=D.summarize(storage({'wellness:recovery':[{date:'2026-03-14',soreness:{back:4}},{date:'2026-03-15',soreness:{chest:0,arms:3,legs:9}}]}),today,28);
 assert.equal(state.soreness.Chest,0);
 assert.equal(state.soreness.Biceps,3);
 assert.equal(state.soreness.Back,null);
 assert.equal(state.soreness.Quads,null);
});
test('compares recorded reps only for matching exercise and load, excluding timed sets',()=>{
 const entries={};
 for(const [date,reps] of [['2026-03-14',8],['2026-03-15',10]]) entries['nexus_workout_'+date]={data:{sessionId:date,log:[{exName:'Pull-ups',reps,weight:5},{exName:'Hold',reps,unit:'sec'}]}};
 const state=D.summarize(storage(entries),today,7);
 assert.equal(state.trends.length,1);
 assert.deepEqual(state.trends[0].days,[['2026-03-15',10],['2026-03-14',8]]);
});
test('empty data has no invented activity or soreness',()=>{
 const state=D.summarize(storage({}),today,7);
 assert.equal(state.sessions.length,0);
 assert.ok(Object.values(state.sets).every(v=>v===0));
 assert.ok(Object.values(state.soreness).every(v=>v===null));
});
