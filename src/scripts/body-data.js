(function () {
  'use strict';
  const groups = {
    Chest: ['Chest'], Shoulders: ['Shoulders','Lateral Delts','Rear Delts','Delts'],
    Back: ['Back','Lats','Lower Lats','Scapula','Spinal Erectors'],
    Biceps: ['Biceps','Brachialis'], Triceps: ['Triceps'], Forearms: ['Forearms','Grip','Wrists'],
    Core: ['Core','Deep Core','Full Core','Obliques','Hip Flexors'],
    Quads: ['Quads'], Glutes: ['Glutes'], Hamstrings: ['Hamstrings'], Calves: ['Calves']
  };
  const recoveryKeys = { Chest:'chest', Shoulders:'shoulders', Back:'back', Biceps:'arms', Triceps:'arms', Forearms:'arms', Core:'core', Quads:'legs', Glutes:'legs', Hamstrings:'legs', Calves:'legs' };
  function dateKey(d) { return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-'); }
  function daysEnding(today, count) {
    const base = new Date(today.getFullYear(),today.getMonth(),today.getDate(),12);
    return Array.from({length:count}, (_,i) => { const d=new Date(base); d.setDate(d.getDate()-count+1+i); return dateKey(d); });
  }
  function read(storage,key,fallback) { try { const v=JSON.parse(storage.getItem(key)); return v == null ? fallback : v; } catch { return fallback; } }
  function identity(s) { return s.sessionId || (s.source === 'gym' ? 'gym:'+s.dayIndex : 'live:'+(s.startTs || s.session?.date || 'legacy')); }
  function sessionsFor(storage, dates) {
    const result=[];
    dates.forEach(date => {
      const data=read(storage,'nexus_workout_'+date,{}).data;
      if (!data || typeof data !== 'object') return;
      const sessions=new Map();
      (Array.isArray(data.sessions) ? data.sessions : []).forEach(s => { if(s && typeof s==='object') sessions.set(identity(s),s); });
      if(data.source==='gym' || data.startTs || data.session || (Array.isArray(data.log) && data.log.length)) sessions.set(identity(data),data);
      sessions.forEach(s => {
        const seen=new Set();
        const logs=(Array.isArray(s.log) ? s.log : []).filter(l => {
          // Gym stores only completed sets, including sets logged without a rep count.
          if(!l || l.isWarmup || (!(Number(l.reps)>0) && !(s.source==='gym' && l.source==='gym' && l.id))) return false;
          const id=l.id || [l.exId,l.set,l.ts || ''].join(':');
          if(seen.has(id)) return false;
          seen.add(id); return true;
        });
        if(logs.length) result.push({date,id:identity(s),source:s.source || 'live',dayIndex:s.dayIndex,finished:!!(s.finished || s.done),logs});
      });
    });
    return result.sort((a,b)=>b.date.localeCompare(a.date));
  }
  function summarize(storage,today,count) {
    const dates=daysEnding(today,count), sessions=sessionsFor(storage,dates);
    const sets=Object.fromEntries(Object.keys(groups).map(g=>[g,0]));
    let unclassified=0;
    sessions.forEach(s=>s.logs.forEach(l=>{
      // Older gym records stored the entire split on every set.
      const labels=s.source==='gym' && l.muscleScope!=='exercise' ? [] : (Array.isArray(l.muscles) ? l.muscles : []);
      const matches=Object.keys(groups).filter(g=>groups[g].some(label=>labels.includes(label)));
      if(!matches.length) unclassified++;
      matches.forEach(g=>sets[g]++);
    }));
    const reports=read(storage,'wellness:recovery',[]);
    const report=(Array.isArray(reports) ? reports : []).find(r=>r && r.date===dates[dates.length-1]);
    const soreness=Object.fromEntries(Object.keys(groups).map(g=>{
      const v=report?.soreness?.[recoveryKeys[g]];
      return [g,typeof v==='number' && v>=0 && v<=5 ? v : null];
    }));
    const daily=dates.map(date=>({date,sets:sessions.filter(s=>s.date===date).reduce((n,s)=>n+s.logs.length,0)}));
    const performances=new Map();
    sessions.forEach(s=>s.logs.forEach(l=>{
      const plan=typeof window!=='undefined' ? window.NexusTrainingPlan : null;
      const name=l.exName || (s.source==='gym' && plan?.splits[s.dayIndex]?.exercises[Number(String(l.id).split(':')[0])]?.[0]);
      if(!name || l.unit==='sec' || !(Number(l.reps)>0) || !Number.isFinite(Number(l.reps))) return;
      const load=typeof l.weight==='number' && l.weight>0 ? l.weight : null;
      const key=JSON.stringify([name,load]);
      if(!performances.has(key)) performances.set(key,{name,load,days:new Map()});
      const days=performances.get(key).days;
      days.set(s.date,Math.max(days.get(s.date)||0,Number(l.reps)));
    }));
    const trends=Array.from(performances.values()).map(p=>({...p,days:Array.from(p.days).sort((a,b)=>b[0].localeCompare(a[0]))})).filter(p=>p.days.length>1);
    return {sessions,sets,soreness,daily,unclassified,trends};
  }
  const api={groups,recoveryKeys,dateKey,daysEnding,sessionsFor,summarize};
  if(typeof module!=='undefined' && module.exports) module.exports=api;
  if(typeof window!=='undefined') window.NexusBodyData=api;
})();
