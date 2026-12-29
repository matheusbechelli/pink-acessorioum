/* ═══════════════ BANCO DE DADOS — Firebase (Firestore, plano grátis) ═══════════════
   Usado pela loja (index.html) e pelo painel (admin.html).
   - loja/catalogo  campo "json": a lista de produtos inteira (a loja gasta 1 leitura por visita)
   - fotos/{id}     fotos novas enviadas pelo painel: p = pequena (cards), g = grande (janela da peça)
   - pedidos/{id}   histórico de pedidos (só o login do painel enxerga)
   - pedidos/_clientes  cadastros de clientes (idem; ver clientes.js)
   As regras de acesso ficam no console do Firebase (cópia em firebase/firestore.rules). */
const FIREBASE = {
  apiKey: "AIzaSyCgtoswo4jwhsBjZqaWNC2xc1LbbPZ6mdQ",
  authDomain: "pink-acessorium.firebaseapp.com",
  projectId: "pink-acessorium",
  storageBucket: "pink-acessorium.firebasestorage.app",
  messagingSenderId: "193100017771",
  appId: "1:193100017771:web:f0f3df77d18f1701b1012e",
};
const FS_REST = `https://firestore.googleapis.com/v1/projects/${FIREBASE.projectId}/databases/(default)/documents/`;

// Loja: lê o catálogo sem precisar de login nem da biblioteca do Firebase
async function lerCatalogoPublico(){
  const r = await fetch(FS_REST + 'loja/catalogo?key=' + FIREBASE.apiKey, { cache: 'no-store' });
  if(!r.ok) throw new Error('Firebase respondeu ' + r.status);
  const d = await r.json();
  return JSON.parse(d.fields.json.stringValue);
}

/* ---- Fotos ----
   - Fotos antigas (Supabase) têm cópias leves no próprio site: fotos-leves/p = cards, g = janela da peça.
   - Fotos enviadas pelo painel depois da troca para o Firebase são guardadas como "fb:<id>" e buscadas no banco.
   Se a cópia leve faltar, tenta a original. */
const FOTOS_LEVES_ATE = 1796158521515;
const FOTO_VAZIA = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
function srcFoto(url, tam){
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const s = String(url || '');
  if(s.startsWith('fb:')) return `src="${FOTO_VAZIA}" data-fb="${esc(s.slice(3))}" data-tam="${tam === 'g' ? 'g' : 'p'}"`;
  const l = s.match(/^fotos\/([^\/?#]+)\.(jpe?g|png)$/i);   // fotos antigas do próprio site: versões em alta em fotos-leves/*/local
  if(l) return `src="fotos-leves/${tam === 'g' ? 'g' : 'p'}/local/${esc(l[1])}.webp" data-original="${esc(s)}"`;
  const m = s.match(/\/fotos-novas\/([^\/?#]+-(\d{13})-[a-z0-9]+)\.\w+$/);
  return m && Number(m[2]) <= FOTOS_LEVES_ATE ? `src="fotos-leves/${tam}/${esc(m[1])}.webp" data-original="${esc(url)}"` : `src="${esc(url)}"`;
}
document.addEventListener('error', e => {
  const o = e.target.dataset && e.target.dataset.original;
  if(o){ delete e.target.dataset.original; e.target.src = o; }
}, true);

const fotosFb = new Map();
function pegarFotoFb(id, tam){
  const chave = id + '/' + tam;
  if(!fotosFb.has(chave)){
    const p = fetch(FS_REST + 'fotos/' + encodeURIComponent(id) + '?mask.fieldPaths=' + tam + '&key=' + FIREBASE.apiKey)
      .then(r => { if(!r.ok) throw new Error(r.status); return r.json(); })
      .then(d => d.fields[tam].stringValue);
    p.catch(() => fotosFb.delete(chave));   // deixa tentar de novo depois
    fotosFb.set(chave, p);
  }
  return fotosFb.get(chave);
}
function mostrarFotoFb(img){
  if(img.dataset.fbPronta) return;
  img.dataset.fbPronta = '1';
  pegarFotoFb(img.dataset.fb, img.dataset.tam || 'p').then(src => { img.src = src; }, () => { delete img.dataset.fbPronta; });
}
new MutationObserver(ms => {
  for(const m of ms){
    if(m.type === 'attributes'){ if(m.target.dataset.fb) { delete m.target.dataset.fbPronta; mostrarFotoFb(m.target); } continue; }
    for(const n of m.addedNodes){
      if(n.nodeType !== 1) continue;
      if(n.matches('img[data-fb]')) mostrarFotoFb(n);
      n.querySelectorAll('img[data-fb]').forEach(mostrarFotoFb);
    }
  }
}).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-fb'] });

/* ---- Painel: acesso completo (precisa das bibliotecas firebase-*-compat carregadas antes) ----
   Imita o jeito de usar do Supabase que o painel já tinha (sb.from(...).select/update/insert/delete/upsert,
   sb.auth e sb.storage), para o resto do painel continuar igual. */
function criarBancoAdmin(){
  firebase.initializeApp(FIREBASE);
  const auth = firebase.auth(), db = firebase.firestore();
  const catRef = db.collection('loja').doc('catalogo');
  const pedidos = db.collection('pedidos');
  const erro = e => ({ message: (e && e.message) || String(e), code: e && e.code });
  const passa = (row, filtros) => filtros.every(([c, v]) => row[c] === v);
  const lerCat = snap => snap.exists ? JSON.parse(snap.get('json') || '[]') : [];
  const gravarCat = (tx, rows) => {
    const json = JSON.stringify(rows);
    if(json.length > 1000000) throw new Error('O catálogo ficou grande demais para o banco grátis. Fale com quem cuida do site.');
    tx.set(catRef, { json });
  };
  let ultimoTs = '';
  const novoTs = () => {   // sempre diferente do anterior (o painel usa para saber se alguém mexeu na peça)
    let t = new Date().toISOString();
    if(t <= ultimoTs) t = new Date(Date.parse(ultimoTs) + 1).toISOString();
    return ultimoTs = t;
  };
  const MODELO = { cod: null, nome: null, cat: null, preco: 0, de: 0, tag: '', img: null, imgs: null, pos: null,
    sizes: null, letras: null, cores: null, cats_extra: null, estoque: null, ativo: true, data: null };
  const pedDec = d => { const x = d.data(); return { id: d.id, criado_em: x.criado_em, estado: x.estado, desfazer: x.desfazer ?? null, pago: x.pago ?? null, pagtos: x.pagtos ?? null, desc: x.desc ?? null, cli: x.cli ?? null, parc: x.parc ?? null, dados: JSON.parse(x.dados || '{}') }; };
  const pedEnc = v => { const o = { ...v }; delete o.id; if('dados' in o) o.dados = JSON.stringify(o.dados ?? {}); return o; };

  async function produtos(q){
    if(q.op === 'select'){
      let rows = lerCat(await catRef.get({ source: 'server' })).filter(r => passa(r, q.f));
      if(q.ord){ const [c, asc] = q.ord; rows.sort((a, b) => (a[c] > b[c] ? 1 : a[c] < b[c] ? -1 : 0) * (asc ? 1 : -1)); }
      return rows;
    }
    return db.runTransaction(async tx => {
      let rows = lerCat(await tx.get(catRef)), feitos = [];
      if(q.op === 'update'){
        rows = rows.map(r => passa(r, q.f) ? (feitos.push(r = { ...r, ...q.v, updated_at: novoTs() }), r) : r);
      } else if(q.op === 'insert'){
        let id = rows.reduce((m, r) => Math.max(m, r.id), 0);
        const ts = novoTs();
        feitos = (Array.isArray(q.v) ? q.v : [q.v]).map(v => ({ ...MODELO, ...v, id: ++id, created_at: ts, updated_at: ts }));
        rows = [...rows, ...feitos];
      } else if(q.op === 'delete'){
        feitos = rows.filter(r => passa(r, q.f)); rows = rows.filter(r => !passa(r, q.f));
      } else throw new Error('Operação não suportada: ' + q.op);
      if(feitos.length) gravarCat(tx, rows);
      return feitos;
    });
  }

  async function tabelaPedidos(q){
    const porId = q.f.find(([c]) => c === 'id');
    if(q.op === 'select'){
      let rows;
      if(porId){ const d = await pedidos.doc(porId[1]).get({ source: 'server' }); rows = d.exists ? [pedDec(d)] : []; }
      else{
        let c = pedidos;
        if(q.ord) c = c.orderBy(q.ord[0], q.ord[1] ? 'asc' : 'desc');
        rows = (await c.get({ source: 'server' })).docs.map(pedDec);
      }
      rows = rows.filter(r => passa(r, q.f));
      return q.rg ? rows.slice(q.rg[0], q.rg[1] + 1) : rows;
    }
    if(q.op === 'upsert'){
      const lista = Array.isArray(q.v) ? q.v : [q.v];
      return db.runTransaction(async tx => {
        const refs = lista.map(v => pedidos.doc(v.id));
        const snaps = []; for(const r of refs) snaps.push(await tx.get(r));
        const feitos = [];
        lista.forEach((v, i) => {
          if(snaps[i].exists && q.o.ignoreDuplicates) return;
          tx.set(refs[i], { estado: 'fechado', desfazer: null, ...pedEnc(v) }); feitos.push(v);
        });
        return feitos;
      });
    }
    if(q.op === 'update'){
      if(!porId) throw new Error('Pedido sem id');
      const ref = pedidos.doc(porId[1]);
      return db.runTransaction(async tx => {
        const d = await tx.get(ref);
        if(!d.exists) return [];
        const row = pedDec(d);
        if(!passa(row, q.f)) return [];
        tx.update(ref, pedEnc(q.v));
        return [{ ...row, ...q.v }];
      });
    }
    if(q.op === 'delete'){
      if(!porId) throw new Error('Pedido sem id');
      await pedidos.doc(porId[1]).delete();
      return [];
    }
    throw new Error('Operação não suportada: ' + q.op);
  }

  class Consulta {
    constructor(t){ this.t = t; this.op = 'select'; this.f = []; this.ord = null; this.rg = null; this.o = {}; }
    select(){ return this; }
    update(v){ this.op = 'update'; this.v = v; return this; }
    insert(v){ this.op = 'insert'; this.v = v; return this; }
    delete(){ this.op = 'delete'; return this; }
    upsert(v, o){ this.op = 'upsert'; this.v = v; this.o = o || {}; return this; }
    eq(c, v){ this.f.push([c, v]); return this; }
    order(c, o){ this.ord = [c, !(o && o.ascending === false)]; return this; }
    range(a, b){ this.rg = [a, b]; return this; }
    then(ok, nok){
      const rodar = this.t === 'produtos' ? produtos : this.t === 'pedidos' ? tabelaPedidos : null;
      const p = rodar ? Promise.resolve().then(() => rodar(this)) : Promise.reject(new Error('Tabela desconhecida: ' + this.t));
      return p.then(data => ({ data, error: null }), e => { console.error(e); return { data: null, error: erro(e) }; }).then(ok, nok);
    }
  }

  // Fotos novas: guardadas no próprio banco (o Storage do Firebase exige cartão)
  const lerArquivo = f => new Promise((ok, nok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => nok(r.error); r.readAsDataURL(f); });
  async function reduzir(file, max, q){
    const url = URL.createObjectURL(file);
    try{
      const im = new Image(); im.src = url; await im.decode();
      const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
      x.imageSmoothingQuality = 'high'; x.drawImage(im, 0, 0, c.width, c.height);
      let d = c.toDataURL('image/webp', q);
      if(!d.startsWith('data:image/webp')) d = c.toDataURL('image/jpeg', q);   // Safari não gera webp
      return d;
    } finally { URL.revokeObjectURL(url); }
  }
  const idDaFoto = nome => String(nome).replace(/\.\w+$/, '');

  // Cadastros de clientes: um documento só, na mesma área protegida dos pedidos. Não tem "criado_em",
  // então nunca aparece na lista de pedidos. Cada cliente é um texto em c.<id> e grava sem mexer nas outras.
  const cliRef = pedidos.doc('_clientes');
  const cadastros = {
    ler: async () => { const d = await cliRef.get({ source: 'server' }); return (d.exists && d.get('c')) || {}; },
    gravar: (id, texto) => db.runTransaction(async tx => { await tx.get(cliRef); tx.set(cliRef, { c: { [id]: texto } }, { merge: true }); }),
  };

  return {
    clientes: cadastros,
    from: t => new Consulta(t),
    auth: {
      getSession: () => new Promise(ok => { const parar = auth.onAuthStateChanged(u => { parar(); ok({ data: { session: u ? { user: { email: u.email } } : null } }); }); }),
      signInWithPassword: ({ email, password }) => auth.signInWithEmailAndPassword(email, password)
        .then(c => ({ data: { user: { email: c.user.email } }, error: null }), e => ({ data: {}, error: erro(e) })),
      signOut: () => auth.signOut(),
    },
    storage: { from: () => ({
      upload: async (nome, file) => {
        try{
          let p = await reduzir(file, 1200, .9);   // cards em alta qualidade
          if(p.length > 450000) p = await reduzir(file, 1000, .85);
          const cabe = 1000000 - p.length;           // p + g precisam caber num documento (1 MB)
          let g = file.size * 1.37 < cabe ? await lerArquivo(file) : await reduzir(file, 1600, .85);
          if(g.length > cabe) g = await reduzir(file, 1200, .8);
          if(g.length > cabe) g = p;                 // usa a mesma da capa
          if(p.length > 950000) throw new Error('Essa foto é grande demais. Tente outra.');
          await db.collection('fotos').doc(idDaFoto(nome)).set({ p, g });
          return { error: null };
        }catch(e){ return { error: erro(e) }; }
      },
      getPublicUrl: nome => ({ data: { publicUrl: 'fb:' + idDaFoto(nome) } }),
    }) },
  };
}
