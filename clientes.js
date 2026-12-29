/* ═══════════════ CLIENTES (só o painel usa) ═══════════════
   As fichas saem do histórico de pedidos: cada nome vira uma ficha sozinho, sem cadastrar nada.
   Quando a loja preenche dados ou junta nomes, a ficha ganha um cadastro, guardado no Firebase em
   pedidos/_clientes (mesma proteção dos pedidos: só o login do painel lê).

   Cadastro: { id, criado, nome, nomes: [outros nomes, sem acento], whats, insta, aniv: 'MM-DD', cidade, banho,
               anel, obs, vip, junto: id da ficha em que esta foi juntada, apagado, pend: ainda não está no banco }
   Pedido:   h.cli = id do cadastro escolhido na venda. Sem h.cli, vale o nome escrito no pedido.
   Este arquivo só declara funções; admin.html chama iniciarClientes() no fim. */

const CLI_DIAS_INATIVA = 60;     // sem comprar há mais que isso = inativa
const CLI_CHAVE = 'pinkClientes';
const CLI_SEP = '_sep';          // nomes parecidos que a loja disse que são pessoas diferentes
const CLI_CAMPOS = [['whats', 'WhatsApp', 'tel', '(13) 99999-9999'], ['insta', 'Instagram', 'text', '@usuario'], ['aniv', 'Aniversário', 'text', 'dia/mês, ex: 25/03'],
  ['cidade', 'Cidade', 'text', ''], ['banho', 'Preferência de banho', 'text', 'Ouro, ródio...'], ['anel', 'Numeração de anel', 'text', 'Ex: 16'], ['obs', 'Observações', 'area', '']];
const CLI_FILTROS = [
  ['todas', 'Todas', ''],
  ['vip', 'VIP', 'Clientes que você marcou como VIP na ficha.'],
  ['recorrentes', 'Recorrentes', 'Compraram 2 vezes ou mais.'],
  ['novas', 'Novas', 'Fizeram a primeira compra no período escolhido (sem período: neste mês).'],
  ['uma', 'Uma compra só', 'Compraram uma única vez até hoje.'],
  ['pararam', 'Pararam de comprar', `Compraram 2 vezes ou mais, mas estão há mais de ${CLI_DIAS_INATIVA} dias sem comprar.`],
  ['inativas', 'Inativas', `Última compra há mais de ${CLI_DIAS_INATIVA} dias.`],
  ['aniver', 'Aniversariantes', 'Fazem aniversário no mês escolhido (sem mês: neste mês).'],
];
const CLI_ORDENS = { total: ['Mais gastaram', (a, b) => b.total - a.total], n: ['Mais pedidos', (a, b) => b.n - a.n || b.total - a.total],
  ticket: ['Maior ticket médio', (a, b) => b.ticket - a.ticket], ultima: ['Compra mais recente', (a, b) => b.ultima - a.ultima], nome: ['Nome (A a Z)', (a, b) => a.nome.localeCompare(b.nome, 'pt-BR')] };

let clientes = {};
let cliErro = false;
let cliTela = { modo: 'lista' };   // lista | ficha {id} | form {id, nome, aoSalvar} | escolher {titulo, exceto, acao, nova}
let cliFiltro = 'todas', cliParecidas = [];
let histCliente = '';              // histórico mostrando só os pedidos desta ficha

/* ---- Guardar e sincronizar ---- */
function carregarClientesLocais(){
  try{ clientes = JSON.parse(localStorage.getItem(CLI_CHAVE) || '{}') || {}; }catch(e){ clientes = {}; }
}
function salvarClientesLocais(){ try{ localStorage.setItem(CLI_CHAVE, JSON.stringify(clientes)); }catch(e){} }
function gravarCliente(...lista){
  lista.forEach(c => { c.pend = true; clientes[c.id] = c; });
  salvarClientesLocais();
  Promise.resolve(sincronizando).then(sincronizarHistorico);
}
const cliTexto = ({ pend, ...c }) => JSON.stringify(c);
async function sincronizarClientes(){
  try{
    for(const c of Object.values(clientes).filter(c => c.pend)){
      const texto = cliTexto(c);
      await sb.clientes.gravar(c.id, texto);
      if(clientes[c.id] && cliTexto(clientes[c.id]) === texto) clientes[c.id].pend = false;
    }
    const banco = await sb.clientes.ler(), novo = {};
    for(const [id, texto] of Object.entries(banco)) try{ novo[id] = JSON.parse(texto); }catch(e){}
    for(const c of Object.values(clientes)) if(c.pend) novo[c.id] = c;
    clientes = novo; cliErro = false;
  }catch(e){ console.error(e); cliErro = true; }
  salvarClientesLocais();
}

/* ---- De quem é cada pedido ---- */
const chaveNome = n => normalizarTexto(String(n || '')).replace(/[^a-z0-9]+/g, ' ').trim();
const cliAtiva = id => { const c = clientes[id]; return !!c && id !== CLI_SEP && !c.apagado; };
function cliRaiz(id){   // ficha em que esta foi juntada
  for(let i = 0; i < 20 && clientes[id].junto && cliAtiva(clientes[id].junto); i++) id = clientes[id].junto;
  return id;
}
function indiceNomes(){
  const m = new Map();
  Object.values(clientes).filter(c => cliAtiva(c.id)).sort((a, b) => String(a.criado).localeCompare(String(b.criado)))
    .forEach(c => [chaveNome(c.nome), ...(c.nomes || [])].forEach(k => { if(k && !m.has(k)) m.set(k, cliRaiz(c.id)); }));
  return m;
}
function idDoPedido(h, indice){
  if(h.cli && cliAtiva(h.cli)) return cliRaiz(h.cli);
  const k = chaveNome(h.cliente);
  return indice.get(k) || 'n:' + k;
}
function idAtual(id, indice = indiceNomes()){   // a ficha pode ter ganhado cadastro ou sido juntada depois
  if(id.startsWith('n:')) return indice.get(id.slice(2)) || id;
  return cliAtiva(id) ? cliRaiz(id) : id;
}
function contasDe(pedidos){
  const s = { n: pedidos.length, total: 0, pago: 0, falta: 0, ultima: 0, primeira: 0 };
  for(const h of pedidos){
    const t = Date.parse(h.criado);
    s.total += devidoCent(h); s.pago += pagoCent(h); s.falta += faltaCent(h);
    s.ultima = Math.max(s.ultima, t); s.primeira = s.primeira ? Math.min(s.primeira, t) : t;
  }
  s.ticket = s.n ? Math.round(s.total / s.n) : 0;
  return s;
}
// Todas as fichas (com ou sem cadastro). Pedido com a baixa desfeita não conta como compra.
function montarClientes(){
  const indice = indiceNomes(), m = new Map();
  for(const h of historico){
    if(h.estado === 'desfeito') continue;
    const id = idDoPedido(h, indice);
    if(!m.has(id)) m.set(id, []);
    m.get(id).push(h);
  }
  Object.values(clientes).forEach(c => { if(cliAtiva(c.id) && cliRaiz(c.id) === c.id && !m.has(c.id)) m.set(c.id, []); });
  return [...m].map(([id, pedidos]) => {
    pedidos.sort((a, b) => Date.parse(b.criado) - Date.parse(a.criado));
    const cad = cliAtiva(id) ? clientes[id] : null;
    return { id, cad, pedidos, nome: cad ? cad.nome : (pedidos[0].cliente || '').trim() || 'Sem nome', ...contasDe(pedidos) };
  });
}
const acharFicha = id => { const x = idAtual(id); return montarClientes().find(c => c.id === x); };

/* ---- Criar, juntar e separar ---- */
let cliUltimoTs = 0;
function novoCadastro(nome, dados = {}){
  cliUltimoTs = Math.max(Date.now(), cliUltimoTs + 1);   // o cadastro mais antigo fica com o nome
  return { id: 'c' + crypto.randomUUID().replace(/-/g, ''), criado: new Date(cliUltimoTs).toISOString(), nome: nome.trim(), nomes: [], ...dados };
}
// Ficha que só existe pelo nome ganha cadastro
function garantirCadastro(ficha){
  if(ficha.cad) return ficha.cad;
  const c = novoCadastro(ficha.nome, { nomes: [ficha.id.slice(2)] });
  clientes[c.id] = c;
  return c;
}
function juntarFichas(de, para){
  const p = garantirCadastro(para), mexidos = [p];
  if(de.cad){
    CLI_CAMPOS.forEach(([k]) => { if(!p[k] && de.cad[k]) p[k] = de.cad[k]; });
    if(de.cad.vip) p.vip = true;
    de.cad.junto = p.id; mexidos.push(de.cad);
  }else p.nomes = [...new Set([...(p.nomes || []), de.id.slice(2)])];
  gravarCliente(...mexidos);
  return p.id;
}
const nomesJuntados = c => [
  ...(c.nomes || []).filter(k => k !== chaveNome(c.nome)).map(k => ({ nome: k, chave: k })),
  ...Object.values(clientes).filter(x => cliAtiva(x.id) && x.junto === c.id).map(x => ({ nome: x.nome, id: x.id })),
];
function moverPedido(h, cad){ h.cli = cad.id; h.cliPend = true; salvarHistorico(); }

/* ---- Nomes parecidos (só sugere; quem decide é a loja) ---- */
function distancia(a, b){
  let ant = Array.from({ length: b.length + 1 }, (_, i) => i);
  for(let i = 1; i <= a.length; i++){
    const at = [i];
    for(let j = 1; j <= b.length; j++) at[j] = Math.min(ant[j] + 1, at[j - 1] + 1, ant[j - 1] + (a[i - 1] !== b[j - 1]));
    ant = at;
  }
  return ant[b.length];
}
function nomesParecidos(a, b){
  if(!a || !b || a === b) return false;
  let x = a.split(' '), y = b.split(' ');
  if(x.length > y.length) [x, y] = [y, x];
  if(x[0] === y[0] && x.every(p => y.some(q => q === p || (p.length < 3 && q.startsWith(p))))) return true;   // Maria / Maria Silva / Maria S
  const c = a.replace(/ /g, ''), d = b.replace(/ /g, ''), max = Math.min(c.length, d.length) >= 9 ? 2 : Math.min(c.length, d.length) >= 5 ? 1 : 0;
  return c === d || (Math.abs(c.length - d.length) <= max && distancia(c, d) <= max);
}
const parDeNomes = (a, b) => [chaveNome(a.nome), chaveNome(b.nome)].sort().join('|');
function acharParecidas(fichas){
  const sep = new Set((clientes[CLI_SEP] || {}).pares || []), pares = [];
  for(let i = 0; i < fichas.length; i++) for(let j = i + 1; j < fichas.length; j++)
    if(nomesParecidos(chaveNome(fichas[i].nome), chaveNome(fichas[j].nome)) && !sep.has(parDeNomes(fichas[i], fichas[j]))) pares.push([fichas[i], fichas[j]]);
  return pares;
}

/* ---- Tela ---- */
const cliData = t => t ? new Date(t).toLocaleDateString('pt-BR') : '—';
const cliPedidos = n => `${n} ${n === 1 ? 'pedido' : 'pedidos'}`;
const cliReais = c => reais(c / 100);
const cliMesAgora = () => mesDaData(new Date().toISOString());
const cliAniv = a => a ? a.slice(3) + '/' + a.slice(0, 2) : '';
const cliInativa = c => c.n > 0 && Date.now() - c.ultima > CLI_DIAS_INATIVA * 864e5;
function lerAniversario(t){   // 25/03 ou 25/03/1998 → '03-25' · vazio → '' · inválido → null
  if(!t.trim()) return '';
  const m = t.trim().match(/^(\d{1,2})\D(\d{1,2})(\D\d{2,4})?$/);
  if(!m || +m[2] < 1 || +m[2] > 12 || +m[1] < 1 || +m[1] > new Date(2024, +m[2], 0).getDate()) return null;
  return m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
}
const soDigitos = t => String(t || '').replace(/\D/g, '');
function buscaCliente(c, q){
  const palavras = chaveNome(q).split(' ').filter(Boolean), dig = soDigitos(q);
  const alvo = chaveNome([c.nome, ...(c.cad ? nomesJuntados(c.cad).map(x => x.nome) : [])].join(' '));
  return palavras.every(p => alvo.includes(p)) || (dig.length >= 4 && !!c.cad && soDigitos(c.cad.whats).includes(dig));
}

function listaFiltrada(fichas){
  const periodo = $('cPeriodo').value, noPeriodo = t => mesDaData(new Date(t).toISOString()).startsWith(periodo || cliMesAgora());
  const mesAniv = (periodo.length === 7 ? periodo : cliMesAgora()).slice(5);
  const passa = {
    todas: () => true, vip: c => c.cad && c.cad.vip, recorrentes: c => c.n >= 2, novas: c => c.n > 0 && noPeriodo(c.primeira), uma: c => c.n === 1,
    pararam: c => c.n >= 2 && cliInativa(c), inativas: cliInativa, aniver: c => c.cad && c.cad.aniv && c.cad.aniv.startsWith(mesAniv + '-'),
  }[cliFiltro];
  const q = $('cBusca').value.trim();
  return fichas.filter(c => passa(c) && (!q || buscaCliente(c, q)))
    // com período escolhido, os valores são só os daquele período
    .map(c => periodo ? { ...c, ...contasDe(c.pedidos.filter(h => mesDaData(h.criado).startsWith(periodo))) } : c)
    .filter(c => !periodo || c.n || cliFiltro === 'aniver')
    .sort(CLI_ORDENS[$('cOrdem').value][1]);
}
function renderListaClientes(){
  const fichas = montarClientes(), periodo = $('cPeriodo').value;
  const meses = [...new Set(historico.filter(h => h.estado !== 'desfeito').map(h => mesDaData(h.criado)))].sort().reverse(), anos = [...new Set(meses.map(m => m.slice(0, 4)))];
  $('cPeriodo').innerHTML = '<option value="">Desde o início</option>' + anos.map(a => `<option value="${a}">Ano de ${a}</option>`).join('')
    + meses.map(m => `<option value="${m}">${escapeHtml(nomeMes(m))}</option>`).join('');
  $('cPeriodo').value = [...anos, ...meses].includes(periodo) ? periodo : '';
  const com = fichas.filter(c => c.n), mes = cliMesAgora();
  $('cCartoes').innerHTML = [['Total de clientes', fichas.length], ['Clientes recorrentes', com.filter(c => c.n >= 2).length],
    ['Novas clientes no mês', com.filter(c => mesDaData(new Date(c.primeira).toISOString()) === mes).length], ['Clientes inativas', com.filter(cliInativa).length]]
    .map(([t, v]) => `<div><span>${t}</span><b>${v}</b></div>`).join('');
  $('cFiltros').innerHTML = CLI_FILTROS.map(([v, t]) => `<button type="button" data-c="filtro" data-v="${v}" aria-pressed="${v === cliFiltro}">${t}</button>`).join('');
  $('cDica').textContent = CLI_FILTROS.find(f => f[0] === cliFiltro)[2];
  $('cParecidas').style.display = cliParecidas.length ? '' : 'none';
  $('cParecidasTit').textContent = `Nomes parecidos para conferir (${cliParecidas.length})`;
  $('cParecidasLista').innerHTML = cliParecidas.map(([a, b], i) => `<div class="c-par"><span><b>${escapeHtml(a.nome)}</b> (${cliPedidos(a.n)}) e <b>${escapeHtml(b.nome)}</b> (${cliPedidos(b.n)})</span>
      <span class="c-par-bt"><button type="button" class="btn btn-ghost btn-sm" data-c="par-sim" data-i="${i}">Mesma pessoa</button><button type="button" class="btn btn-ghost btn-sm" data-c="par-nao" data-i="${i}">Pessoas diferentes</button></span></div>`).join('');
  const lista = listaFiltrada(fichas);
  $('cStatus').textContent = cliErro ? 'Não consegui atualizar os cadastros agora. Mostrando o que está guardado neste aparelho.' : '';
  $('cQtd').textContent = `${lista.length} ${lista.length === 1 ? 'cliente' : 'clientes'}`;
  $('cLista').innerHTML = lista.map(c => `<button type="button" class="c-linha" data-c="ficha" data-id="${escapeHtml(c.id)}">
      <span class="c-nome">${escapeHtml(c.nome)}${c.cad && c.cad.vip ? ' <i class="c-vip">VIP</i>' : ''}</span><b>${cliReais(c.total)}</b>
      <small>${cliPedidos(c.n)}${c.n ? ` · Última compra: ${cliData(c.ultima)}` : ''}${cliFiltro === 'aniver' ? ` · Aniversário: ${cliAniv(c.cad.aniv)}` : ''}</small>
      <small>${$('cOrdem').value === 'ticket' ? `Ticket médio ${cliReais(c.ticket)}` : c.falta ? `<span class="h-falta">Falta ${cliReais(c.falta)}</span>` : ''}</small></button>`).join('')
    || `<p class="p-vazio">${fichas.length ? 'Nenhuma cliente encontrada.' : 'As clientes aparecem aqui quando você fechar pedidos.'}</p>`;
}
function renderFicha(){
  const c = acharFicha(cliTela.id);
  if(!c){ cliTela = { modo: 'lista' }; return renderClientes(); }
  cliTela.id = c.id;
  const cad = c.cad || {}, juntados = c.cad ? nomesJuntados(cad) : [], tel = soDigitos(cad.whats);
  const valor = k => {
    if(!cad[k]) return '<em>Não preenchido</em>';
    if(k === 'aniv') return cliAniv(cad.aniv);
    if(k === 'whats' && tel.length >= 10) return `<a href="https://wa.me/${tel.length <= 11 ? '55' + tel : tel}" target="_blank" rel="noopener">${escapeHtml(cad.whats)}</a>`;
    if(k === 'insta') return `<a href="https://instagram.com/${encodeURIComponent(cad.insta.replace(/^@/, ''))}" target="_blank" rel="noopener">@${escapeHtml(cad.insta.replace(/^@/, ''))}</a>`;
    return escapeHtml(cad[k]);
  };
  $('cOutra').innerHTML = `<div class="c-cab"><div><h3>${escapeHtml(c.nome)}${cad.vip ? ' <i class="c-vip">VIP</i>' : ''}</h3>
      <small>${c.n ? `Cliente desde ${escapeHtml(nomeMes(mesDaData(new Date(c.primeira).toISOString())))}` : 'Ainda sem pedidos'}</small></div>
      <div class="c-cab-bt"><button type="button" class="btn btn-ghost btn-sm" data-c="vip">${cad.vip ? 'Tirar VIP' : 'Marcar VIP'}</button><button type="button" class="btn btn-ghost btn-sm" data-c="editar">Editar</button></div></div>
    <div class="c-num">${[['Total em pedidos', cliReais(c.total)], ['Total pago', cliReais(c.pago)], ['Saldo devedor', cliReais(c.falta), c.falta ? 'h-falta' : ''], ['Quantidade de pedidos', c.n],
      ['Ticket médio dos pedidos', cliReais(c.ticket)], ['Última compra', cliData(c.ultima)]].map(([t, v, cls = '']) => `<div><span>${t}</span><b class="${cls}">${v}</b></div>`).join('')}</div>
    <h4>Informações pessoais</h4>
    <div class="c-info">${CLI_CAMPOS.map(([k, t]) => `<div><span>${t}</span><span>${valor(k)}</span></div>`).join('')}</div>
    ${juntados.length ? `<h4>Outros nomes nesta ficha</h4><div class="c-info">${juntados.map((x, i) => `<div><span style="text-transform:capitalize">${escapeHtml(x.nome)}</span><button type="button" class="btn btn-ghost btn-sm" data-c="separar" data-i="${i}">Separar</button></div>`).join('')}</div>` : ''}
    ${blocoFichaVencimentos(c.pedidos)}
    <h4>Pedidos</h4>
    <div class="c-peds">${c.pedidos.map(h => `<div class="c-ped"><div><b>${h.itens.filter(i => !i.extra).map(i => `${i.qtd > 1 ? i.qtd + 'x ' : ''}${escapeHtml(i.nome)}`).join(' + ') || h.itens.map(i => escapeHtml(i.nome)).join(' + ') || 'Pedido'}</b>
        <small>${cliData(Date.parse(h.criado))} · ${escapeHtml(formasDe(h))}${chaveNome(h.cliente) !== chaveNome(c.nome) ? ` · no nome de ${escapeHtml(h.cliente)}` : ''}</small></div>
        <div><b>${cliReais(devidoCent(h))}</b>${faltaCent(h) ? `<small class="h-falta">Falta ${cliReais(faltaCent(h))}</small>` : ''}<button type="button" class="c-link" data-c="mover" data-id="${escapeHtml(h.id)}">Trocar cliente</button></div></div>`).join('') || '<p class="p-vazio">Nenhum pedido ainda.</p>'}</div>
    <div class="p-botoes"><button type="button" class="btn btn-ghost" data-c="juntar">Juntar com outra ficha</button>
      ${c.n ? '<button type="button" class="btn btn-primary" data-c="historico">Histórico completo de pedidos</button>' : ''}</div>`;
}
function renderFormCliente(){
  const c = cliTela.id ? acharFicha(cliTela.id) : null, cad = (c && c.cad) || {}, nome = c ? c.nome : cliTela.nome || '';
  $('cOutra').innerHTML = `<h3>${c ? 'Editar cliente' : 'Cadastrar cliente'}</h3><form id="cForm" autocomplete="off">
    <div class="campo"><label for="cf_nome">Nome</label><input type="text" id="cf_nome" value="${escapeHtml(nome)}" required></div>
    <div class="grid2">${CLI_CAMPOS.map(([k, t, tipo, dica]) => `<div class="campo"${tipo === 'area' ? ' style="grid-column:1 / -1"' : ''}><label for="cf_${k}">${t}</label>${tipo === 'area'
      ? `<textarea id="cf_${k}" rows="3" style="width:100%">${escapeHtml(cad[k] || '')}</textarea>`
      : `<input type="${tipo}" id="cf_${k}" placeholder="${dica}" value="${escapeHtml(k === 'aniv' ? cliAniv(cad.aniv) : cad[k] || '')}">`}</div>`).join('')}</div>
    <div class="erro" id="cErro" role="alert"></div>
    <div class="p-botoes">${c && c.cad ? '<button type="button" class="btn btn-excluir" data-c="apagar">Apagar cadastro</button>' : ''}
      <button type="button" class="btn btn-ghost" data-c="voltar">Cancelar</button><button type="submit" class="btn btn-primary">Salvar</button></div></form>`;
}
function renderEscolher(){
  $('cOutra').innerHTML = `<h3>${escapeHtml(cliTela.titulo)}</h3>
    <div class="h-filtros"><input type="search" id="cEscBusca" placeholder="Buscar cliente..." aria-label="Buscar cliente" autocomplete="off"></div>
    ${cliTela.nova ? '<div class="p-botoes" style="justify-content:flex-start"><button type="button" class="btn btn-ghost btn-sm" data-c="escolher-nova">+ Cadastrar outra cliente</button></div>' : ''}
    <div id="cEscLista"></div>`;
  renderEscLista();
}
function renderEscLista(){
  const q = $('cEscBusca').value.trim(), exceto = cliTela.exceto;
  $('cEscLista').innerHTML = montarClientes().filter(c => c.id !== exceto && (!q || buscaCliente(c, q))).sort(CLI_ORDENS.nome[1]).slice(0, 60)
    .map(c => `<button type="button" class="c-linha" data-c="escolher" data-id="${escapeHtml(c.id)}"><span class="c-nome">${escapeHtml(c.nome)}</span><small>${cliPedidos(c.n)}</small></button>`).join('')
    || '<p class="p-vazio">Nenhuma cliente encontrada.</p>';
}
function renderClientes(){
  const lista = cliTela.modo === 'lista';
  $('cVerLista').style.display = lista ? '' : 'none';
  $('cOutra').style.display = $('btnVoltarClientes').style.display = lista ? 'none' : '';
  ({ lista: renderListaClientes, ficha: renderFicha, form: renderFormCliente, escolher: renderEscolher })[cliTela.modo]();
}
function irParaClientes(tela){ cliTela = tela; if(tela.modo === 'lista') cliParecidas = acharParecidas(montarClientes()); renderClientes(); $('dlgClientes').scrollTop = 0; }
function abrirClientes(tela = { modo: 'lista' }){ irParaClientes(tela); if(!$('dlgClientes').open) $('dlgClientes').showModal(); }
function voltarClientes(){
  if(cliTela.fechar) return $('dlgClientes').close();   // veio da tela "Fechar pedido"
  if((cliTela.modo === 'form' || cliTela.modo === 'escolher') && cliTela.de) return irParaClientes({ modo: 'ficha', id: cliTela.de });
  irParaClientes({ modo: 'lista' });
}
// Chegou coisa nova do banco: atualiza a tela, menos no meio de um formulário ou escolha
function clientesMudaram(){
  if($('dlgClientes').open && cliTela.modo === 'lista'){ cliParecidas = acharParecidas(montarClientes()); renderListaClientes(); }
  if($('dlgClientes').open && cliTela.modo === 'ficha') renderFicha();
  if($('dlgPedido').open) renderVinculo();
}

function salvarFormCliente(){
  const nome = $('cf_nome').value.trim(), k = chaveNome(nome), aniv = lerAniversario($('cf_aniv').value);
  if(!k){ $('cErro').textContent = 'Escreva o nome da cliente.'; return; }
  if(aniv === null){ $('cErro').textContent = 'Escreva o aniversário como dia/mês, por exemplo 25/03.'; return; }
  const dados = Object.fromEntries(CLI_CAMPOS.map(([c]) => [c, c === 'aniv' ? aniv : $('cf_' + c).value.trim()]));
  const fichas = montarClientes(), atual = cliTela.id ? fichas.find(c => c.id === idAtual(cliTela.id)) : null;
  const mesma = fichas.find(c => c !== atual && chaveNome(c.nome) === k), mexidos = [];
  let cad;
  if(atual){
    if(mesma && !mesma.cad && !confirm(`Já existem pedidos no nome de ${mesma.nome}. Eles vão entrar nesta ficha.\n\nÉ a mesma pessoa?`)) return;
    cad = garantirCadastro(atual);
    const antiga = chaveNome(cad.nome);
    if(antiga !== k) cad.nomes = [...new Set([...(cad.nomes || []), antiga])];   // os pedidos com o nome antigo continuam aqui
    Object.assign(cad, dados, { nome });
  }else{
    if(mesma){
      if(!confirm(`Já existe uma ficha de ${mesma.nome} (${cliPedidos(mesma.n)}).\n\nOK = cadastrar OUTRA pessoa com o mesmo nome\nCancelar = não cadastrar`)) return;
      mexidos.push(garantirCadastro(mesma));   // os pedidos antigos continuam com a primeira
    }
    cad = novoCadastro(nome, dados);
  }
  const aoSalvar = cliTela.aoSalvar;
  gravarCliente(...mexidos, cad);
  if(aoSalvar) aoSalvar(cad); else irParaClientes({ modo: 'ficha', id: cad.id });
}

function cliqueClientes(e){
  const b = e.target.closest('[data-c]'); if(!b) return;
  const acao = b.dataset.c;
  if(acao === 'filtro'){ cliFiltro = b.dataset.v; return renderListaClientes(); }
  if(acao === 'ficha') return irParaClientes({ modo: 'ficha', id: b.dataset.id });
  if(acao === 'nova') return irParaClientes({ modo: 'form' });
  if(acao === 'voltar') return voltarClientes();
  if(acao === 'par-sim' || acao === 'par-nao'){
    const [x, y] = cliParecidas[b.dataset.i];
    if(acao === 'par-nao'){
      const s = clientes[CLI_SEP] || { id: CLI_SEP, pares: [] };
      s.pares = [...new Set([...s.pares, parDeNomes(x, y)])]; gravarCliente(s);
    }else{
      const [fica, sai] = !!x.cad !== !!y.cad ? (x.cad ? [x, y] : [y, x]) : x.nome.length >= y.nome.length ? [x, y] : [y, x];   // fica o cadastro, ou o nome mais completo
      if(!confirm(`Juntar ${sai.nome} na ficha de ${fica.nome}?\n\nOs pedidos das duas ficam numa ficha só. Dá para separar depois.`)) return;
      juntarFichas(sai, fica);
    }
    return irParaClientes({ modo: 'lista' });
  }
  if(acao === 'escolher'){ const alvo = acharFicha(b.dataset.id); return alvo && cliTela.acao(alvo); }
  if(acao === 'escolher-nova'){
    return cliTela.nova();
  }
  if(acao === 'apagar'){
    const c = acharFicha(cliTela.id);
    if(!c || !c.cad || !confirm(`Apagar o cadastro de ${c.nome}?\n\nSomem os dados pessoais e os nomes juntados. Os pedidos continuam no histórico.`)) return;
    c.cad.apagado = true; CLI_CAMPOS.forEach(([k]) => { c.cad[k] = ''; });
    gravarCliente(c.cad); return irParaClientes({ modo: 'lista' });
  }
  const c = cliTela.modo === 'ficha' && acharFicha(cliTela.id); if(!c) return;
  if(acao === 'editar') return irParaClientes({ modo: 'form', id: c.id, de: c.id });
  if(acao === 'vip'){ const cad = garantirCadastro(c); cad.vip = !cad.vip; gravarCliente(cad); return irParaClientes({ modo: 'ficha', id: cad.id }); }
  if(acao === 'historico'){ $('dlgClientes').close(); return abrirHistoricoDe(c.id); }
  if(acao === 'separar'){
    const x = nomesJuntados(c.cad)[b.dataset.i];
    if(!x || !confirm(`Tirar "${x.nome}" desta ficha? Os pedidos desse nome voltam para uma ficha separada.`)) return;
    if(x.id){ clientes[x.id].junto = ''; gravarCliente(clientes[x.id]); }
    else{ c.cad.nomes = c.cad.nomes.filter(k => k !== x.chave); gravarCliente(c.cad); }
    return renderFicha();
  }
  if(acao === 'juntar') return irParaClientes({ modo: 'escolher', titulo: `Juntar ${c.nome} com qual ficha?`, exceto: c.id, de: c.id, acao: alvo => {
    if(!confirm(`Juntar ${c.nome} na ficha de ${alvo.nome}?\n\nOs pedidos das duas ficam numa ficha só, com o nome ${alvo.nome}. Dá para separar depois.`)) return;
    irParaClientes({ modo: 'ficha', id: juntarFichas(acharFicha(c.id), alvo) });
  } });
  if(acao === 'mover'){
    const idPed = b.dataset.id, ped = () => historico.find(h => h.id === idPed);
    const passar = (cad, ...mais) => { const h = ped(); if(!h) return; moverPedido(h, cad); gravarCliente(...mais, cad); renderHistorico(); irParaClientes({ modo: 'ficha', id: cad.id }); };
    return irParaClientes({ modo: 'escolher', titulo: 'De quem é este pedido?', exceto: c.id, de: c.id,
      acao: alvo => { if(confirm(`Passar este pedido para a ficha de ${alvo.nome}?`)) passar(garantirCadastro(alvo)); },
      nova: () => irParaClientes({ modo: 'form', de: c.id, nome: c.nome, aoSalvar: cad => passar(cad) }) });
  }
}

/* ---- Histórico de uma cliente só ---- */
function abrirHistoricoDe(id){
  histCliente = id || ''; $('hBusca').value = '';
  if(id){ $('hMes').value = ''; filtroCor = ''; }
  renderHistorico();
  if(!$('dlgHistorico').open) $('dlgHistorico').showModal();
  $('dlgHistorico').scrollTop = 0;
}
// Devolve o filtro do histórico e escreve o aviso "só os pedidos de..."
function filtroHistCliente(){
  const caixa = $('hCliente');
  if(!histCliente){ caixa.style.display = 'none'; return () => true; }
  const indice = indiceNomes(), id = idAtual(histCliente, indice), c = acharFicha(id);
  caixa.style.display = '';
  caixa.innerHTML = `<span>Só os pedidos de <b>${escapeHtml(c ? c.nome : 'cliente')}</b></span><button type="button" class="btn btn-ghost btn-sm">Ver todos</button>`;
  return h => idDoPedido(h, indice) === id;
}

/* ---- Escolher a cliente no "Fechar pedido" ---- */
function renderVinculo(){
  const texto = pedido.cliente.trim(), k = chaveNome(texto), fichas = montarClientes();
  if(pedido.cli && !cliAtiva(pedido.cli)) pedido.cli = '';
  const escolhida = pedido.cli && fichas.find(c => c.id === cliRaiz(pedido.cli));
  const iguais = k ? fichas.filter(c => chaveNome(c.nome) === k) : [], doNome = k && fichas.find(c => c.id === idAtual('n:' + k));
  const certa = escolhida || (iguais.length < 2 && doNome);
  const sug = !k || escolhida || (pedido.editando && certa) ? [] : fichas.filter(c => c !== certa && buscaCliente(c, texto)).sort((a, b) => b.n - a.n || b.ultima - a.ultima).slice(0, 6);
  $('pVinculo').innerHTML = !k ? '' : certa ? `<span class="h-ok">✓ Vai para a ficha de ${escapeHtml(certa.nome)}</span> · ${cliPedidos(certa.n)}`
    : iguais.length > 1 ? 'Há mais de uma cliente com esse nome. Escolha na lista:'
    : (sug.length ? 'Se for uma destas, toque no nome. Se não, a ficha nova é criada sozinha.' : 'Cliente nova: a ficha é criada sozinha com esse nome.') + ' <button type="button" class="c-link" data-nova>Preencher os dados agora</button>';
  $('pSugestoes').innerHTML = sug.map(c => `<button type="button" data-cliente="${escapeHtml(c.id)}"><b>${escapeHtml(c.nome)}</b> <small>${cliPedidos(c.n)}${c.n ? ' · ' + cliData(c.ultima) : ''}${c.cad && c.cad.whats ? ' · ' + escapeHtml(c.cad.whats) : ''}</small></button>`).join('');
}
function usarCliente(nome, idCadastro){
  pedido.cliente = nome; pedido.cli = idCadastro || ''; $('pCliente').value = nome;
  salvarPedido(); renderResumoPedido(); renderVinculo();
}

function iniciarClientes(){
  carregarClientesLocais();
  $('cOrdem').innerHTML = Object.entries(CLI_ORDENS).map(([v, [t]]) => `<option value="${v}">${t}</option>`).join('');
  $('btnAbrirClientes').addEventListener('click', () => { abrirClientes(); sincronizarHistorico(); });
  $('btnFecharClientes').addEventListener('click', () => $('dlgClientes').close());
  $('btnVoltarClientes').addEventListener('click', voltarClientes);
  $('dlgClientes').addEventListener('click', cliqueClientes);
  $('dlgClientes').addEventListener('submit', e => { e.preventDefault(); salvarFormCliente(); });
  $('dlgClientes').addEventListener('input', e => { if(e.target.id === 'cEscBusca') renderEscLista(); if(e.target.id === 'cBusca') renderListaClientes(); });
  $('cPeriodo').addEventListener('change', renderListaClientes);
  $('cOrdem').addEventListener('change', renderListaClientes);
  $('hCliente').addEventListener('click', e => { if(e.target.closest('button')) abrirHistoricoDe(''); });
  $('pSugestoes').addEventListener('click', e => {
    const b = e.target.closest('[data-cliente]'), c = b && acharFicha(b.dataset.cliente);
    if(c) usarCliente(c.nome, c.cad && c.id);
  });
  $('pVinculo').addEventListener('click', e => {
    if(e.target.closest('[data-nova]')) abrirClientes({ modo: 'form', nome: pedido.cliente.trim(), fechar: true, aoSalvar: cad => { $('dlgClientes').close(); usarCliente(cad.nome, cad.id); } });
  });
}
