(function () {
  'use strict';
  const D=window.NexusBodyData;
  if(!D) return;
  const paths={
    Shoulders:'M65 54 Q48 54 42 73 Q39 84 49 91 L61 89 Q63 75 73 63 Z',
    Chest:'M74 56 Q81 57 88 61 L88 89 Q75 93 62 86 Q64 70 74 56 Z',
    Core:'M63 96 Q75 100 88 96 L88 145 Q82 154 76 158 Q65 143 63 120 Z',
    Biceps:'M43 92 Q49 96 60 94 Q60 110 53 126 L39 128 Q38 111 43 92 Z',
    Triceps:'M43 92 Q49 96 60 94 Q60 110 53 126 L39 128 Q38 111 43 92 Z',
    Forearms:'M38 132 L53 130 Q49 151 39 169 Q33 177 28 173 Q27 162 38 132 Z',
    Back:'M74 55 L88 60 L88 143 Q77 154 66 141 Q61 119 61 94 Q63 69 74 55 Z',
    Glutes:'M67 148 Q77 155 88 153 L88 181 Q76 190 61 181 Q59 165 67 148 Z',
    Quads:'M64 157 Q76 162 88 169 Q87 198 83 222 Q71 231 60 221 Q56 190 64 157 Z',
    Hamstrings:'M61 188 Q75 193 88 184 L83 222 Q70 231 60 221 Q56 205 61 188 Z',
    Calves:'M61 229 Q72 233 83 229 Q84 249 78 271 L76 284 L62 284 Q58 264 58 249 Z'
  };
  const front=['Shoulders','Chest','Core','Biceps','Forearms','Quads','Calves'];
  const back=['Shoulders','Back','Triceps','Forearms','Glutes','Hamstrings','Calves'];
  const outline='M77 42 L103 42 L106 51 Q128 54 138 72 L145 103 Q148 119 152 131 L162 161 Q165 175 155 180 L146 177 L134 149 L122 126 L116 105 Q113 128 119 150 Q132 173 127 195 L120 228 L122 247 Q122 268 115 285 L118 293 Q117 298 102 298 L98 289 L96 262 L94 227 L90 188 L86 227 L84 262 L82 289 L78 298 Q63 298 62 293 L65 285 Q58 268 58 247 L60 228 L53 195 Q48 173 61 150 Q67 128 64 105 L58 126 L46 149 L34 177 L25 180 Q15 175 18 161 L28 131 Q32 119 35 103 L42 72 Q52 54 74 51 Z';
  function figure(side,state,mode,selected) {
    const list=side==='Front' ? front : back;
    const regions=list.map(g=>{
      const value=mode==='activity' ? state.sets[g] : state.soreness[g];
      const level=value==null || value===0 ? 0 : mode==='activity' ? Math.min(4,Math.ceil(value/4)) : Math.min(4,Math.ceil(value*4/5));
      const path=paths[g];
      return '<g class="bi-region bi-level-'+level+(mode==='soreness' && value===0?' bi-fresh':'')+(g===selected?' is-selected':'')+'" data-muscle="'+g+'"><path d="'+path+'"/><path d="'+path+'" transform="translate(180 0) scale(-1 1)"/></g>';
    }).join('');
    return '<figure class="bi-figure"><svg viewBox="10 0 160 302" aria-hidden="true"><path class="bi-outline" d="'+outline+'"/><ellipse class="bi-outline" cx="90" cy="24" rx="16" ry="20"/>'+regions+'</svg><figcaption>'+side+'</figcaption></figure>';
  }
  function el(tag,cls,text) { const e=document.createElement(tag); if(cls)e.className=cls; if(text!=null)e.textContent=text; return e; }
  function button(label,pressed,action) {
    const b=el('button','bi-button',label); b.type='button'; b.setAttribute('aria-pressed',String(pressed)); b.addEventListener('click',action); return b;
  }
  function mount(host) {
    const recoveryOnly=host.dataset.bodyInsights==='recovery';
    let mode=recoveryOnly?'soreness':'activity', range=28, selected='Chest', performanceKey='', sessionKey='';
    const requestedDays=new Set();
    let lastData='';
    function refreshIfChanged() {
      if(JSON.stringify(D.summarize(localStorage,new Date(),range))!==lastData) render();
    }
    async function loadHistory(count) {
      if(!window.NexusWorkoutStore) return;
      const dates=D.daysEnding(new Date(),count).filter(d=>!requestedDays.has(d));
      dates.forEach(d=>requestedDays.add(d));
      for(let i=0;i<dates.length;i+=8) await Promise.all(dates.slice(i,i+8).map(d=>window.NexusWorkoutStore.load(d)));
      if(dates.length) refreshIfChanged();
    }
    function render() {
      const focused=host.contains(document.activeElement) && document.activeElement.tagName==='BUTTON' ? document.activeElement.textContent : null;
      const state=D.summarize(localStorage,new Date(),range);
      lastData=JSON.stringify(state);
      const sessionId=s=>s.date+'|'+s.id;
      const selectedSession=state.sessions.find(s=>sessionId(s)===sessionKey);
      if(selectedSession) {
        state.sets=Object.fromEntries(Object.keys(D.groups).map(g=>[g,0]));
        selectedSession.logs.forEach(l=>{
          if(selectedSession.source==='gym' && l.muscleScope!=='exercise') return;
          Object.keys(D.groups).forEach(g=>{
            if(D.groups[g].some(label=>(l.muscles || []).includes(label))) state.sets[g]++;
          });
        });
      } else sessionKey='';
      host.replaceChildren();
      const header=el('div','bi-heading');
      const titles=el('div'); titles.append(el('span','bi-kicker','Training intelligence'),el('h2','',recoveryOnly?'Muscle recovery':'Body & training'));
      header.append(titles); host.append(header);
      const grid=el('div','bi-grid'), map=el('article','bi-card bi-map');
      const toolbar=el('div','bi-toolbar');
      toolbar.append(el('h3','','Muscle map'));
      if(!recoveryOnly) {
        const tabs=el('div','bi-segment');
        ['activity','soreness'].forEach(m=>tabs.append(button(m==='activity'?'Workout activity':'Soreness',mode===m,()=>{mode=m;render();})));
        toolbar.append(tabs);
      }
      map.append(toolbar);
      if(!recoveryOnly && mode==='activity' && state.sessions.length) {
        const picker=el('select','bi-select');
        picker.setAttribute('aria-label','Muscle map workout');
        const all=el('option','','All workouts in period');all.value='';picker.append(all);
        state.sessions.forEach(s=>{
          const option=el('option','',s.date+' · '+(s.source==='gym'?'Gym '+(Number(s.dayIndex)+1):'Live workout'));
          option.value=sessionId(s);picker.append(option);
        });
        picker.value=sessionKey;
        picker.addEventListener('change',()=>{sessionKey=picker.value;render();});
        map.append(picker);
      }
      const figures=el('div','bi-figures');
      figures.innerHTML=figure('Front',state,mode,selected)+figure('Back',state,mode,selected);
      figures.addEventListener('click',e=>{const g=e.target.closest('[data-muscle]'); if(g){selected=g.dataset.muscle;render();}});
      map.append(figures);
      const legend=el('p','bi-note',mode==='activity'?'Color shows logged working sets for the selected workout or period.':'Green means no reported soreness today. Warmer colors mean higher soreness. Gray means no check-in. This is not a medical recovery assessment.');
      map.append(legend);
      const detail=el('div','bi-detail');
      const groups=el('div','bi-muscles');
      Object.keys(D.groups).forEach(g=>groups.append(button(g,g===selected,()=>{selected=g;render();})));
      const sore=state.soreness[selected];
      const count=state.sets[selected];
      detail.append(el('strong','',selected),el('span','',count+(count===1?' set':' sets')+' · '+(sore==null?'No check-in today':'Soreness '+sore+'/5 today')));
      map.append(detail,groups);
      if(recoveryOnly) {
        const link=el('a','bi-link','Open training insights →');link.href='/gym.html#bodyInsights';map.append(link);
      }
      grid.append(map);
      if(!recoveryOnly) {
        const stack=el('div','bi-stack'), trend=el('article','bi-card');
        const bar=el('div','bi-toolbar');bar.append(el('h3','','Training exposure'));
        const select=el('div','bi-segment');
        [7,28,56].forEach(n=>select.append(button(n+'d',range===n,()=>{range=n;render();if(n===56) loadHistory(n).catch(()=>{});})));
        bar.append(select);trend.append(bar);
        const weeks=[];
        for(let i=0;i<state.daily.length;i+=7) weeks.push(state.daily.slice(i,i+7));
        const totals=weeks.map(w=>w.reduce((n,d)=>n+d.sets,0));
        const chart=el('div','bi-chart'), max=Math.max(1,...totals);
        totals.forEach((v,i)=>{
          const col=el('div','bi-column'), track=el('div','bi-track'), fill=el('div','bi-fill');
          fill.style.height=(v/max*100)+'%';track.append(fill);
          col.append(el('strong','',String(v)),track,el('span','','W'+(i+1)));
          col.setAttribute('aria-label','Week '+(i+1)+': '+v+' working sets');chart.append(col);
        });
        trend.append(chart,el('p','bi-note','Working sets per week. This shows training exposure, not measured physical adaptation.'));
        if(state.unclassified) trend.append(el('p','bi-note',state.unclassified+' sets lack exercise-level muscle data.'));
        const performance=el('article','bi-card');
        performance.append(el('h3','','Performance trends'));
        if(!state.trends.length) performance.append(el('p','bi-note','Log the same exercise on two dates to compare recorded reps.'));
        if(state.trends.length) {
          const picker=el('select','bi-select');
          picker.setAttribute('aria-label','Exercise performance');
          const key=t=>JSON.stringify([t.name,t.load]);
          state.trends.forEach(t=>{
            const option=el('option','',t.name+(t.load==null?'':' · load '+t.load));
            option.value=key(t);picker.append(option);
          });
          if(!state.trends.some(t=>key(t)===performanceKey)) performanceKey=key(state.trends[0]);
          picker.value=performanceKey;
          picker.addEventListener('change',()=>{performanceKey=picker.value;render();});
          const t=state.trends.find(t=>key(t)===performanceKey);
          const difference=t.days[0][1]-t.days[1][1];
          performance.append(picker,el('div','bi-detail',t.days[0][1]+' reps · '+(difference>0?'+':'')+difference+' vs prior'));
          const chart=el('div','bi-chart'), points=t.days.slice(0,8).reverse(), max=Math.max(...points.map(p=>p[1]));
          points.forEach(([date,reps])=>{
            const col=el('div','bi-column'), track=el('div','bi-track'), fill=el('div','bi-fill');
            fill.style.height=(reps/max*100)+'%';track.append(fill);
            col.append(el('strong','',String(reps)),track,el('span','',date.slice(5)));
            chart.append(col);
          });
          performance.append(chart);
        }
        performance.append(el('p','bi-note','Best recorded reps on each date, grouped by exercise and recorded load. Unrecorded loads may differ.'));
        const history=el('article','bi-card');history.append(el('h3','','Logged sessions'));
        if(!state.sessions.length) history.append(el('p','bi-note','No working sets logged in this period yet.'));
        state.sessions.slice(0,6).forEach(s=>{
          const row=el('details','bi-session'), summary=el('summary');
          const split=window.NexusTrainingPlan?.splits[s.dayIndex]?.name;
          summary.append(el('strong','',s.source==='gym'?'Gym · '+(split || 'Split '+(Number(s.dayIndex)+1)):'Live workout'),el('span','',s.date+' · '+s.logs.length+' sets'+(s.finished?'':' · In progress')));
          row.append(summary);
          const list=el('ul');
          s.logs.forEach(l=>list.append(el('li','',(l.exName || l.id || 'Working set')+' · '+l.reps+' '+(l.unit || 'reps'))));
          row.append(list);history.append(row);
        });
        const link=el('a','bi-link','Open Grind Log →');link.href='/grind-log.html#training-activity';history.append(link);
      stack.append(trend,performance,history);grid.append(stack);
      }
      host.append(grid);
      if(focused) Array.from(host.querySelectorAll('button')).find(b=>b.textContent===focused)?.focus({preventScroll:true});
    }
    render();
    window.addEventListener('storage',render);
    window.addEventListener('nexus:sync-deleted',render);
    window.addEventListener('nexus-progression-change',render);
    window.addEventListener('nexus:body-data-change',render);
    window.addEventListener('nexus:sync-complete',render);
    // Load through the existing sync layer so another device's logs appear here too.
    const sync=window.NexusSync;
    if(sync) {
      sync.load('wellness:recovery').then(refreshIfChanged).catch(()=>{});
      if(!recoveryOnly) loadHistory(28).catch(()=>{});
    }
  }
  function init(){document.querySelectorAll('[data-body-insights]').forEach(mount);}
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',init); else init();
})();
