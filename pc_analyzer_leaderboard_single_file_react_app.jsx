/*
PC Analyzer + Game Compatibility + Leaderboard
Single-file React app (src/App.jsx) + README instructions.

FEATURES
- Detects client hardware info available to browsers:
  • navigator.userAgent
  • navigator.hardwareConcurrency (CPU cores)
  • navigator.deviceMemory (approx RAM in GB)
  • WebGL renderer & vendor (GPU string via WEBGL_debug_renderer_info)
  • Optional small GPU FPS micro-benchmark (canvas) to estimate GPU power
- Local games database (example entries) with minimum & recommended requirements
- Compatibility checker: outputs which games the user's PC "Should Run", "May Run", or "Won't Run"
- Username entry and ability to save your system profile to a global leaderboard stored in Firebase Firestore (optional)
- Leaderboard: ranks saved profiles by a computed score (CPU + RAM + GPU benchmark)

LIMITATIONS & NOTES
- Browsers restrict precise hardware access. The app uses best-effort, browser-exposed info only.
- For an accurate system scan (full GPU model, exact CPU model, SSD/HDD, drivers), a native app or user-provided DXDiag/benchmark is needed.
- Leaderboard requires Firebase project + Firestore; otherwise the app falls back to localStorage-only leaderboard.

HOW TO USE
1) Create a React app (Vite or Create React App). Example with Vite:
   npm create vite@latest pc-analyzer --template react
   cd pc-analyzer
   npm install
2) Replace src/App.jsx with the contents of this file.
3) Install firebase if you want online leaderboard:
   npm install firebase
4) Create a Firebase project and Firestore database (web app). Copy the web config and paste into the FIREBASE_CONFIG constant in the file below.
5) Run: npm run dev (Vite) or npm start (CRA)
6) Deploy: Vercel / Netlify / Render are recommended for static hosting.

PRIVACY
- If you enable the online leaderboard, the app will store the username and the detected specs in Firestore. Do not store sensitive personal data.

--------------------------------------------------
-- START OF App.jsx
--------------------------------------------------
*/

import React, { useEffect, useState } from 'react';

// If you want the online leaderboard, paste your Firebase Web SDK config here
// and set USE_FIREBASE = true. Otherwise the app uses localStorage for leaderboard.
const USE_FIREBASE = false; // set true if you configured Firebase and installed firebase package
const FIREBASE_CONFIG = {
  apiKey: "YOUR_API_KEY",
  authDomain: "YOUR_PROJECT.firebaseapp.com",
  projectId: "YOUR_PROJECT",
  storageBucket: "YOUR_PROJECT.appspot.com",
  messagingSenderId: "...",
  appId: "..."
};

// Minimal games database (example). Each game has min and rec requirements.
const GAMES = [
  { id: 'g1', name: 'Fortnite', min: {cpuCores:2, ramGb:4, gpuScore: 20}, rec: {cpuCores:4, ramGb:8, gpuScore:50} },
  { id: 'g2', name: 'Valorant', min: {cpuCores:2, ramGb:4, gpuScore:15}, rec: {cpuCores:4, ramGb:8, gpuScore:35} },
  { id: 'g3', name: 'Cyberpunk 2077', min: {cpuCores:4, ramGb:8, gpuScore:60}, rec: {cpuCores:8, ramGb:16, gpuScore:120} },
  { id: 'g4', name: 'Minecraft', min: {cpuCores:2, ramGb:2, gpuScore:10}, rec: {cpuCores:4, ramGb:8, gpuScore:25} },
  { id: 'g5', name: 'Apex Legends', min: {cpuCores:4, ramGb:8, gpuScore:35}, rec: {cpuCores:6, ramGb:12, gpuScore:70} }
];

// Utility: compute a simple "GPU score" based on WebGL renderer string heuristics and optional benchmark
function estimateGpuFromRenderer(renderer){
  if(!renderer) return 10; // unknown weak GPU
  const r = renderer.toLowerCase();
  if(r.includes('nvidia')) return 80 + (r.includes('rtx')?40:0);
  if(r.includes('radeon') || r.includes('amd')) return 70 + (r.includes('rx')?30:0);
  if(r.includes('intel')) return 20 + (r.includes('iris')?20:0);
  if(r.includes('adreno')) return 30 + (r.match(/adreno\s(\d+)/)?.[1]? parseInt(r.match(/adreno\s(\d+)/)[1]) : 0);
  if(r.includes('apple')) return 60; // Apple GPUs perform well
  return 25;
}

// Simple scoring function that combines cores, RAM, GPU
function computeScore(spec){
  const cpuWeight = 2.5;
  const ramWeight = 1.8;
  const gpuWeight = 3.0;
  const cores = spec.cores || 1;
  const ram = spec.ramGb || 1;
  const gpu = spec.gpuScore || 10;
  return Math.round(cores*cpuWeight + ram*ramWeight + gpu*gpuWeight);
}

// Game compatibility: returns 'Runs', 'Maybe', or 'No'
function checkCompatibility(game, spec){
  const cpu = spec.cores || 1;
  const ram = spec.ramGb || 1;
  const gpu = spec.gpuScore || 10;
  if(cpu >= game.rec.cpuCores && ram >= game.rec.ramGb && gpu >= game.rec.gpuScore) return 'Runs (Recommended)';
  if(cpu >= game.min.cpuCores && ram >= game.min.ramGb && gpu >= game.min.gpuScore) return 'Runs (Minimum)';
  // partial check
  const matchCount = ['cpu','ram','gpu'].reduce((acc,k)=>{
    if(k==='cpu') acc += (cpu >= game.min.cpuCores)?1:0;
    if(k==='ram') acc += (ram >= game.min.ramGb)?1:0;
    if(k==='gpu') acc += (gpu >= game.min.gpuScore)?1:0;
    return acc;
  },0);
  if(matchCount >= 2) return 'Maybe (Tweaked)';
  return "Won't Run";
}

// Attempt to get WebGL renderer string
function getWebGLRenderer(){
  try{
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    if(!gl) return null;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if(dbg){
      const renderer = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
      const vendor = gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL);
      return (renderer || vendor || null);
    }
    return gl.getParameter(gl.RENDERER) || null;
  }catch(e){
    return null;
  }
}

// Optional micro-benchmark: render simple animated triangles for N frames and measure FPS
async function runGpuBenchmark(durationMs = 1200){
  return new Promise((resolve)=>{
    const canvas = document.createElement('canvas');
    canvas.width = 200; canvas.height = 120;
    const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    if(!gl) return resolve({fps:0, score:10});
    // very simple benchmark: measure requestAnimationFrame frequency for duration
    let frames = 0; const start = performance.now();
    function frame(t){
      frames++;
      if(performance.now() - start < durationMs) requestAnimationFrame(frame);
      else{
        const elapsed = performance.now() - start;
        const fps = frames / (elapsed/1000);
        // map fps to score roughly
        const score = Math.round(Math.min(200, Math.max(10, fps * 1.5)));
        resolve({fps: Math.round(fps), score});
      }
    }
    requestAnimationFrame(frame);
  });
}

// FIREBASE (optional) - lightweight integration
let firebaseApp = null;
let firestore = null;
if(USE_FIREBASE){
  // lazy import to keep non-firebase usage simple
  // To use: npm install firebase and set USE_FIREBASE=true and FIREBASE_CONFIG
  const firebase = require('firebase/app');
  require('firebase/firestore');
  firebaseApp = firebase.initializeApp(FIREBASE_CONFIG);
  firestore = firebaseApp.firestore();
}

export default function App(){
  const [username, setUsername] = useState('');
  const [detected, setDetected] = useState(null);
  const [benchmarking, setBenchmarking] = useState(false);
  const [leaderboard, setLeaderboard] = useState([]);
  const [message, setMessage] = useState('');

  useEffect(()=>{
    loadLocalLeaderboard();
  },[]);

  async function analyze(){
    setMessage('Analisando...');
    const ua = navigator.userAgent || 'Unknown';
    const cores = navigator.hardwareConcurrency || 1;
    const ram = navigator.deviceMemory || 0; // in GB approx
    const renderer = getWebGLRenderer();
    const gpuEstimate = estimateGpuFromRenderer(renderer);
    setDetected({ ua, cores, ramGb: ram, renderer, gpuEstimate, gpuScore: gpuEstimate });
    setMessage('Executando micro-benchmark (opcional) — aguarde ~1.2s');
    setBenchmarking(true);
    try{
      const bench = await runGpuBenchmark(1200);
      const gpuScore = Math.round((gpuEstimate + bench.score)/2);
      const spec = { ua, cores, ramGb: ram, renderer, gpuScore };
      setDetected(spec);
      setMessage('Análise completa. Salve seu perfil para aparecer no ranking.');
    }catch(e){
      setMessage('Benchmark falhou, usando estimativa.');
    }
    setBenchmarking(false);
  }

  function makeProfile(){
    if(!detected) return null;
    const score = computeScore({cores:detected.cores, ramGb:detected.ramGb, gpuScore:detected.gpuScore});
    return { username: username || 'Anon', createdAt: Date.now(), spec: detected, score };
  }

  async function saveProfile(){
    const profile = makeProfile();
    if(!profile) return alert('Faça a análise primeiro.');
    // Save to Firestore if enabled, otherwise to localStorage
    if(USE_FIREBASE && firestore){
      try{
        await firestore.collection('profiles').add(profile);
        alert('Perfil salvo no leaderboard online.');
        fetchLeaderboardOnline();
        return;
      }catch(e){
        console.error(e);
        alert('Falha ao salvar no Firestore. Salvando localmente.');
      }
    }
    // local fallback
    const arr = JSON.parse(localStorage.getItem('pc_leaderboard')||'[]');
    arr.push(profile);
    arr.sort((a,b)=>b.score - a.score);
    localStorage.setItem('pc_leaderboard', JSON.stringify(arr.slice(0,200)));
    setLeaderboard(arr.slice(0,50));
    alert('Perfil salvo localmente.');
  }

  function loadLocalLeaderboard(){
    const arr = JSON.parse(localStorage.getItem('pc_leaderboard')||'[]');
    setLeaderboard(arr.slice(0,50));
  }

  async function fetchLeaderboardOnline(){
    if(!USE_FIREBASE || !firestore) return loadLocalLeaderboard();
    try{
      const snap = await firestore.collection('profiles').orderBy('score','desc').limit(100).get();
      const arr = snap.docs.map(d=>d.data());
      setLeaderboard(arr);
    }catch(e){
      console.error(e);
      loadLocalLeaderboard();
    }
  }

  const profile = makeProfile();

  return (
    <div style={{fontFamily:'Inter,system-ui,Arial',maxWidth:980,margin:'24px auto', padding:12}}>
      <h1 style={{textAlign:'center'}}>PC Analyzer & Game Compatibility</h1>
      <p style={{textAlign:'center',color:'#666'}}>Detecta o que o navegador permite e dá uma estimativa de jogos que seu PC roda. Para ranking online, habilite Firebase e defina USE_FIREBASE=true no código.</p>

      <section style={{marginTop:18,display:'grid',gridTemplateColumns:'1fr 360px',gap:16}}>
        <div style={{background:'#fff',padding:12,borderRadius:8,boxShadow:'0 8px 20px rgba(0,0,0,0.06)'}}>
          <h2>Análise</h2>
          <div style={{display:'flex',gap:8,marginBottom:8}}>
            <input placeholder='Seu nome de usuário (aparecerá no rank)' value={username} onChange={e=>setUsername(e.target.value)} style={{flex:1,padding:8,border:'1px solid #ddd',borderRadius:6}} />
            <button onClick={analyze} style={{padding:'8px 12px',borderRadius:6,background:'#2563eb',color:'#fff',border:'none'}}>Analisar</button>
          </div>
          <div style={{minHeight:80}}>
            {message && <div style={{color:'#111'}}>{message}</div>}
            {detected && (
              <div style={{marginTop:8}}>
                <div><strong>CPU cores:</strong> {detected.cores}</div>
                <div><strong>RAM (est.):</strong> {detected.ramGb} GB</div>
                <div><strong>GPU renderer:</strong> {detected.renderer || 'Não detectado'}</div>
                <div><strong>GPU score (est.):</strong> {detected.gpuScore}</div>
                <div><strong>Score geral:</strong> {computeScore({cores:detected.cores, ramGb:detected.ramGb, gpuScore:detected.gpuScore})}</div>
              </div>
            )}
          </div>

          <div style={{marginTop:12}}>
            <h3>Compatibilidade com jogos (exemplo)</h3>
            {!detected && <div style={{color:'#666'}}>Execute a análise para ver a compatibilidade</div>}
            {detected && (
              <table style={{width:'100%',borderCollapse:'collapse'}}>
                <thead><tr style={{textAlign:'left'}}><th>Jogo</th><th>Resultado</th></tr></thead>
                <tbody>
                  {GAMES.map(g=> (
                    <tr key={g.id}><td style={{padding:'8px 0'}}>{g.name}</td><td style={{padding:'8px 0'}}>{checkCompatibility(g, detected)}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div style={{marginTop:12,display:'flex',gap:8}}>
            <button onClick={saveProfile} disabled={!detected} style={{padding:'8px 12px',borderRadius:6,background:'#10b981',color:'#fff',border:'none'}}>Salvar Perfil / Entrar no Rank</button>
            <button onClick={()=>{ localStorage.removeItem('pc_leaderboard'); setLeaderboard([]); alert('Leaderboard local limpa.'); }} style={{padding:'8px 12px',borderRadius:6,border:'1px solid #ddd'}}>Limpar rank local</button>
          </div>
        </div>

        <aside style={{background:'#fff',padding:12,borderRadius:8,boxShadow:'0 8px 20px rgba(0,0,0,0.06)'}}>
          <h3>Leaderboard</h3>
          <div style={{maxHeight:420,overflowY:'auto'}}>
            {leaderboard.length === 0 ? <div style={{color:'#666'}}>Nenhum perfil salvo ainda.</div> : (
              <ol style={{paddingLeft:16}}>
                {leaderboard.map((p,idx)=> (
                  <li key={idx} style={{marginBottom:10}}>
                    <div style={{fontWeight:700}}>{p.username} <span style={{color:'#666',fontWeight:400}}>— {p.score} pts</span></div>
                    <div style={{color:'#666',fontSize:13}}>{p.spec.cores} cores • {p.spec.ramGb}GB • GPU:{p.spec.gpuScore}</div>
                  </li>
                ))}
              </ol>
            )}
          </div>
          <div style={{marginTop:8}}>
            <button onClick={loadLocalLeaderboard} style={{padding:'6px 10px',borderRadius:6,border:'1px solid #ddd'}}>Atualizar local</button>
            {USE_FIREBASE && <button onClick={fetchLeaderboardOnline} style={{marginLeft:8,padding:'6px 10px',borderRadius:6,background:'#2563eb',color:'#fff',border:'none'}}>Buscar online</button>}
          </div>

          <div style={{marginTop:12,fontSize:12,color:'#666'}}>
            <strong>Nota:</strong> Para ranking global público, habilite USE_FIREBASE=true e configure o FIREBASE_CONFIG no topo do arquivo (crie projeto no console.firebase.google.com e ative Firestore).
          </div>
        </aside>
      </section>

      <footer style={{marginTop:20,textAlign:'center',color:'#888'}}>
        Desenvolvido — usa apenas APIs públicas do navegador. Para funcionalidades adicionais (upload de DXDiag, testes de GPU nativo, comparação com base de dados maior de jogos) peça que eu implemente.
      </footer>
    </div>
  );
}

/*
-- END OF FILE --

Next steps I can do for you (pick any):
1) Convert this into a full multi-page React app with Tailwind and nicer UI.
2) Add full Firebase Firestore integration and rules, plus instructions to deploy and secure.
3) Expand the games database and add a CSV/JSON import tool for game requirements.
4) Create a backend to accept uploaded DXDiag or GPU-Z logs to get precise hardware.
5) Turn this into a native Windows app (Electron) for deep hardware scanning.

Say which one and I will implement it.
*/
