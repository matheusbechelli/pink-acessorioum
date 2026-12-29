/* ═══════════════ PARCELAS E VENCIMENTOS (só o painel usa) ═══════════════
   Para o que a cliente paga direto à loja (não é o parcelamento da maquininha).

   h.parc = { d: 'AAAA-MM-DD' em que o plano foi feito, base: quanto o pedido já tinha pago fora das parcelas (inclui a entrada),
              itens: [{ id, v: valor, d: 'AAAA-MM-DD' vencimento }] }  ou null
   Os pagamentos continuam em h.pagtos; o recebimento de uma parcela leva p = id da parcela.

   Nada de "paga" fica gravado na parcela: parcelasDe(h) calcula tudo a partir do pedido e dos pagamentos.
   Por isso a soma das parcelas em aberto é sempre o que falta pagar, mesmo se mudar desconto, peças ou pagamento.
   Este arquivo só declara funções; admin.html chama iniciarVencimentos() no fim. */

const VENC_AVISO_DIAS = 3;   // o sininho avisa com esta antecedência
const VENC_FILTROS = [['avisos', 'Avisos'], ['aberto', 'Em aberto'], ['atrasadas', 'Atrasadas'], ['hoje', 'Vencem hoje'], ['d3', 'Próximos 3 dias'], ['d7', 'Próximos 7 dias'], ['pagas', 'Pagas'], ['sem', 'Sem vencimento']];
let vencFiltro = 'aberto', parcTela = null;

/* ---- Contas ---- */
const diaTxt = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const hojeDia = () => diaTxt(new Date());
const diaBR = t => t ? t.split('-').reverse().join('/') : '—';
const diasAte = t => Math.round((Date.parse(t + 'T12:00Z') - Date.parse(hojeDia() + 'T12:00Z')) / 864e5);
const somaC = (l, f) => l.reduce((s, x) => s + f(x), 0);
const valorBR = c => (c / 100).toFixed(2).replace('.', ',');
const temPlano = h => !!(h.parc && Array.isArray(h.parc.itens) && h.parc.itens.length);
function somarMeses(dia, n){   // 31/01 + 1 mês = 28/02 (ou 29)
  const [a, m, d] = dia.split('-').map(Number), ultimo = new Date(a, m + n, 0).getDate();
  return diaTxt(new Date(a, m - 1 + n, Math.min(d, ultimo)));
}
function parcelasDe(h){   // valores em centavos
  if(!temPlano(h)) return [];
  const dev = devidoCent(h), base = Math.min(centavos(h.parc.base || 0), dev);
  const it = h.parc.itens.map(x => ({ id: x.id, data: x.d, v: centavos(x.v), pago: 0 })), marcado = new Map(it.map(x => [x.id, 0]));
  let livre = -base;   // dinheiro sem parcela certa: abate da mais antiga para a mais nova
  for(const p of pagamentosDe(h)) if(marcado.has(p.p)) marcado.set(p.p, marcado.get(p.p) + centavos(p.v)); else livre += centavos(p.v);
  // o valor do pedido mudou depois (desconto, edição): a diferença fica nas últimas parcelas
  let dif = dev - base - somaC(it, x => x.v);
  const deTras = [...it].reverse();
  if(dif > 0) (deTras.find(x => x.v > marcado.get(x.id)) || deTras[0]).v += dif;
  for(const piso of [x => marcado.get(x.id), () => 0]) for(const x of deTras) if(dif < 0){
    const corte = Math.min(-dif, Math.max(0, x.v - piso(x))); x.v -= corte; dif += corte;
  }
  for(const x of it){ x.pago = Math.min(x.v, marcado.get(x.id)); livre += marcado.get(x.id) - x.pago; }
  for(const x of it) if(livre > 0){ const t = Math.min(livre, x.v - x.pago); x.pago += t; livre -= t; }
  const lista = it.filter(x => x.v > 0);
  lista.forEach((x, i) => { x.nome = lista.length === 1 ? 'Vencimento único' : `Parcela ${i + 1} de ${lista.length}`; });
  if(livre < 0) lista.unshift({ id: 'entrada', nome: 'Entrada em aberto', data: h.parc.d, v: -livre, pago: 0 });   // tiraram o pagamento da entrada
  lista.forEach(x => { x.falta = x.v - x.pago; x.dias = diasAte(x.data); x.sit = !x.falta ? 'paga' : x.dias < 0 ? 'atrasada' : x.dias === 0 ? 'hoje' : 'aberta'; });
  return lista;
}
const corDoPlano = h => !faltaCent(h) ? 'pago' : pagoCent(h) > 0 ? 'andamento' : 'nao';
const textoSit = x => x.sit === 'paga' ? 'Paga' : x.sit === 'hoje' ? 'Vence hoje' : x.dias < 0 ? `Atrasada há ${-x.dias} ${x.dias === -1 ? 'dia' : 'dias'}` : x.dias === 1 ? 'Vence amanhã' : `Vence em ${x.dias} dias`;
const ehAviso = x => x.falta > 0 && x.dias <= VENC_AVISO_DIAS;
// Já pago de verdade: pedido sem nada anotado conta como pago, mas ao criar vencimento passa a dever
const pagosAnotados = h => Array.isArray(h.pagtos) ? h.pagtos : [];
const podeParcelar = h => h.estado === 'fechado' && !temPlano(h) && (Array.isArray(h.pagtos) || h.pago === 'andamento' || h.pago === 'nao' ? faltaCent(h) > 0 : devidoCent(h) > 0 && grupoPag(Number(h.pag)) !== 'cartao');
function todasParcelas(){
  const indice = indiceNomes();
  return historico.filter(h => h.estado === 'fechado' && temPlano(h)).flatMap(h => {
    const cli = nomeNaFicha(h, indice);
    return parcelasDe(h).map(x => ({ ...x, h, cli }));
  }).sort((a, b) => a.data.localeCompare(b.data));
}
function nomeNaFicha(h, indice){ const id = idDoPedido(h, indice); return cliAtiva(id) ? clientes[id].nome : h.cliente; }

/* ---- Linhas usadas no pedido, no painel e na ficha ---- */
function linhaParcela(h, x, { cli = '', pedido = true } = {}){
  const bt = (acao, texto, cls = 'btn-ghost') => `<button type="button" class="btn ${cls} btn-sm" data-vc="${acao}" data-ped="${escapeHtml(h.id)}" data-parc="${escapeHtml(x.id)}">${texto}</button>`;
  return `<div class="v-linha v-${x.sit}"><div>${cli ? `<b>${escapeHtml(cli)}</b>` : ''}<span>${x.nome} · ${diaBR(x.data)}</span>
      <small>${textoSit(x)}${x.pago && x.falta ? ` · já pagou ${cliReais(x.pago)} de ${cliReais(x.v)}` : ''}${pedido ? ` · pedido de ${new Date(h.criado).toLocaleDateString('pt-BR')}` : ''}</small></div>
    <b class="v-valor">${cliReais(x.falta || x.v)}</b>
    <div class="v-bt">${x.falta ? bt('receber', 'Receber', 'btn-primary') + bt('lembrete', 'Lembrar no WhatsApp') : ''}${pedido ? bt('pedido', 'Ver pedido') : ''}</div></div>`;
}
function blocoParcelas(h){
  const bt = (acao, texto) => `<button type="button" class="btn btn-ghost btn-sm" data-vc="${acao}" data-ped="${escapeHtml(h.id)}">${texto}</button>`;
  if(!temPlano(h)) return podeParcelar(h) ? `<div class="h-pagtos v-novo"><span>Vai pagar depois ou em parcelas com você?</span>${bt('plano', 'Cadastrar parcelas ou vencimento')}</div>` : '';
  return `<div class="h-pagtos"><h4>Parcelas e vencimentos</h4>${parcelasDe(h).map(x => linhaParcela(h, x, { pedido: false })).join('')}
    <div class="p-botoes">${bt('plano', 'Editar parcelas')}</div></div>`;
}
function abrirPedidoNoHistorico(id){
  ['dlgVenc', 'dlgClientes', 'dlgPedido'].forEach(d => { if($(d).open) $(d).close(); });
  histCliente = ''; filtroCor = ''; $('hBusca').value = ''; $('hMes').value = '';
  renderHistorico();
  if(!$('dlgHistorico').open) $('dlgHistorico').showModal();
  const d = [...$('hLista').querySelectorAll('details')].find(x => x.dataset.id === id);
  if(d){ d.open = true; d.scrollIntoView({ block: 'start' }); }
}

/* ---- Lembrete no WhatsApp (só abre a conversa com o texto; quem envia é a loja) ---- */
function textoLembrete(h, x){
  const nome = nomeNaFicha(h, indiceNomes()).trim().split(/\s+/)[0] || '', n = nome.charAt(0).toUpperCase() + nome.slice(1).toLowerCase();
  const oque = x.nome.startsWith('Parcela') ? `da ${x.nome.toLowerCase()} do seu pedido` : x.id === 'entrada' ? 'da entrada do seu pedido' : 'do pagamento do seu pedido';
  const quando = x.dias < 0 ? `que venceu em ${diaBR(x.data)}` : x.dias === 0 ? 'que vence hoje' : x.dias === 1 ? 'que vence amanhã' : `que vence em ${diaBR(x.data)}`;
  return `Oi, ${n}! Tudo bem? 💕\n\nPassando para lembrar ${oque} na Pink Acessorium, no valor de ${cliReais(x.falta)}, ${quando}.\n\n${x.dias < 0 ? 'Se já tiver pago, me avisa por favor? ' : ''}Qualquer dúvida é só me chamar!`;
}
function abrirLembrete(h, x){
  const id = idDoPedido(h, indiceNomes()), tel = soDigitos(cliAtiva(id) ? clientes[id].whats : '');
  window.open(`https://wa.me/${tel.length >= 10 ? (tel.length <= 11 ? '55' + tel : tel) : ''}?text=${encodeURIComponent(textoLembrete(h, x))}`, '_blank', 'noopener');
}

/* ---- Cadastrar / editar parcelas ---- */
const novoIdParc = () => 'p' + crypto.randomUUID().slice(0, 8);
function abrirPlano(id){
  const h = historico.find(x => x.id === id); if(!h) return;
  if(temPlano(h)){
    const ps = parcelasDe(h), falta = (ps.find(x => x.id === 'entrada') || { v: 0 }).v;
    parcTela = { modo: 'plano', id, novo: false, base: Math.min(centavos(h.parc.base || 0), devidoCent(h)) - falta,
      linhas: ps.filter(x => x.id !== 'entrada').map(x => ({ id: x.id, v: x.v, d: x.data, pago: x.pago })) };
  }else parcTela = { modo: 'plano', id, novo: true, base: somaC(pagosAnotados(h), p => centavos(p.v)), linhas: [] };
  renderPlano(h);
  if(parcTela.novo) gerarParcelas();
  if(!$('dlgParc').open) $('dlgParc').showModal();
  $('dlgParc').scrollTop = 0;
}
const entradaTela = () => parcTela.novo ? centavos(lerValor($('vEntrada').value.trim() || '0') || 0) : 0;
function precisaSomar(){ const h = historico.find(x => x.id === parcTela.id); return h ? devidoCent(h) - parcTela.base - entradaTela() : 0; }
function renderPlano(h){
  const saldo = devidoCent(h) - parcTela.base, contavaPago = parcTela.novo && !Array.isArray(h.pagtos) && h.pago !== 'andamento' && h.pago !== 'nao';
  const abertas = parcTela.linhas.filter(x => x.pago < x.v);
  $('vTitulo').textContent = parcTela.novo ? 'Cadastrar parcelas' : 'Editar parcelas';
  $('vCorpo').innerHTML = `<p class="ajuda" style="font-size:14px">${escapeHtml(h.cliente)} · pedido de ${new Date(h.criado).toLocaleDateString('pt-BR')} · ${cliReais(devidoCent(h))}${parcTela.base ? ` · já pago fora das parcelas: ${cliReais(parcTela.base)}` : ''}</p>
    ${contavaPago ? '<p class="v-aviso">Este pedido conta como pago hoje. Ao salvar, ele passa a dever o valor das parcelas.</p>' : ''}
    <div class="grid2">
      ${parcTela.novo ? `<div class="campo"><label for="vEntrada">Entrada já recebida (R$)</label><input type="text" inputmode="decimal" id="vEntrada" placeholder="0,00"></div>
      <div class="campo"><label for="vEntForma">Entrada paga em</label><select id="vEntForma">${['pix', 'din', 'cartao'].map(f => `<option value="${f}">${NOME_FORMA[f]}</option>`).join('')}</select></div>
      <div class="campo"><label for="vEntData">Data da entrada</label><input type="date" id="vEntData" value="${hojeDia()}"></div>` : ''}
      <div class="campo"><label for="vQtd">Quantidade de parcelas</label><input type="number" id="vQtd" min="1" max="60" step="1" value="${Math.max(1, abertas.length)}"></div>
      <div class="campo"><label for="vPrim">Primeiro vencimento</label><input type="date" id="vPrim" value="${abertas.length ? abertas[0].d : somarMeses(hojeDia(), 1)}"></div>
    </div>
    <p class="ajuda">Para um vencimento só, deixe 1 parcela.${parcTela.novo ? '' : ' O que já foi pago continua como está.'}</p>
    ${parcTela.novo ? '' : '<button type="button" class="btn btn-ghost btn-sm" data-vp="gerar">Gerar de novo as que faltam</button>'}
    <div id="vLinhas"></div>
    <div id="vSoma"></div>
    <div class="erro" id="vErro" role="alert"></div>
    <div class="p-botoes">${parcTela.novo ? '' : '<button type="button" class="btn btn-excluir" data-vp="tirar">Tirar parcelas</button>'}
      <button type="button" class="btn btn-ghost" data-vp="cancelar">Cancelar</button><button type="button" class="btn btn-primary" data-vp="salvar">Salvar</button></div>`;
  renderLinhasPlano();
}
function gerarParcelas(){
  const n = Math.floor(Number($('vQtd').value)), prim = $('vPrim').value;
  if(!(n >= 1 && n <= 60) || !prim){ $('vErro').textContent = 'Preencha a quantidade (de 1 a 60) e o primeiro vencimento.'; return; }
  $('vErro').textContent = '';
  const ficam = parcTela.linhas.filter(x => x.pago > 0).map(x => ({ ...x, v: x.pago }));   // a parte já paga não muda
  const resto = precisaSomar() - somaC(ficam, x => x.v);
  if(resto < n){ $('vErro').textContent = 'A entrada já cobre o pedido inteiro. Nesse caso, use "Abater pagamento" no pedido.'; parcTela.linhas = ficam; return renderLinhasPlano(); }
  const cada = Math.floor(resto / n);
  parcTela.linhas = [...ficam, ...Array.from({ length: n }, (_, i) => ({ id: novoIdParc(), v: i === n - 1 ? resto - cada * (n - 1) : cada, d: somarMeses(prim, i), pago: 0 }))];
  renderLinhasPlano();
}
function renderLinhasPlano(){
  $('vLinhas').innerHTML = parcTela.linhas.map((x, i) => {
    const paga = x.pago > 0 && x.pago >= x.v;
    return `<div class="v-edita"><span>${i + 1}ª</span><input type="text" inputmode="decimal" data-i="${i}" data-campo="v" value="${valorBR(x.v)}" aria-label="Valor da ${i + 1}ª parcela" ${paga ? 'disabled' : ''}>
      <input type="date" data-i="${i}" data-campo="d" value="${x.d}" aria-label="Vencimento da ${i + 1}ª parcela" ${paga ? 'disabled' : ''}>
      ${paga ? '<small class="h-ok">Paga</small>' : x.pago ? `<small>pago ${cliReais(x.pago)}</small>` : `<button type="button" class="h-tirar" data-vp="menos" data-i="${i}" aria-label="Tirar a ${i + 1}ª parcela">&times;</button>`}</div>`;
  }).join('') + '<button type="button" class="c-link" data-vp="mais">+ Adicionar parcela</button>';
  renderSomaPlano();
}
function renderSomaPlano(){
  const soma = somaC(parcTela.linhas, x => x.v || 0), dif = precisaSomar() - soma;
  $('vSoma').innerHTML = `<div class="h-pagto-res"><span>Soma: <b>${cliReais(soma)}</b></span><span>Tem que somar: <b>${cliReais(precisaSomar())}</b></span></div>`
    + (dif ? `<p class="v-aviso">${dif > 0 ? 'Faltam' : 'Sobram'} ${cliReais(Math.abs(dif))}. <button type="button" class="c-link" data-vp="acertar">Acertar em outra parcela</button></p>` : '');
}
function acertarDiferenca(){
  const dif = precisaSomar() - somaC(parcTela.linhas, x => x.v || 0);
  const alvo = [...parcTela.linhas].reverse().find(x => x !== parcTela.mexida && !(x.pago && x.pago >= x.v) && (x.v || 0) + dif > x.pago);
  if(alvo) alvo.v = (alvo.v || 0) + dif;
  else if(dif > 0) parcTela.linhas.push({ id: novoIdParc(), v: dif, d: proximaData(), pago: 0 });
  else{ $('vErro').textContent = 'Não coube em uma parcela só. Ajuste os valores à mão.'; return; }
  renderLinhasPlano();
}
const proximaData = () => { const u = parcTela.linhas[parcTela.linhas.length - 1]; return u && u.d ? somarMeses(u.d, 1) : somarMeses(hojeDia(), 1); };
function salvarPlano(){
  const h = historico.find(x => x.id === parcTela.id), erro = t => { $('vErro').textContent = t; };
  if(!h) return erro('Não achei mais este pedido.');
  const l = parcTela.linhas, ent = entradaTela(), entTxt = parcTela.novo ? $('vEntrada').value.trim() : '';
  if(entTxt && !(lerValor(entTxt) >= 0)) return erro('Confira o valor da entrada.');
  // outro aparelho pode ter anotado um pagamento com esta janela aberta
  const baseAgora = parcTela.novo ? somaC(pagosAnotados(h), p => centavos(p.v)) : parcTela.base;
  const pagoAgora = new Map(parcelasDe(h).map(x => [x.id, x.pago]));
  if(baseAgora !== parcTela.base || (!parcTela.novo && l.some(x => (pagoAgora.get(x.id) || 0) !== x.pago)) || parcTela.novo === temPlano(h)) return erro('Este pedido mudou enquanto a janela estava aberta. Feche e abra de novo.');
  if(!l.length || l.some(x => !(x.v > 0) || !x.d)) return erro('Preencha o valor e a data de todas as parcelas.');
  if(l.some(x => x.v < x.pago)) return erro('Uma parcela ficou com valor menor do que já foi pago nela.');
  if(precisaSomar() !== somaC(l, x => x.v)) return erro('A soma das parcelas tem que bater com o que falta pagar.');
  const paga = x => x.pago > 0 && x.pago >= x.v;
  const ordem = [...l].sort((a, b) => paga(b) - paga(a) || b.pago > 0 && !a.pago && 1 || a.pago > 0 && !b.pago && -1 || a.d.localeCompare(b.d));   // pagas primeiro: o que foi abatido não troca de parcela
  let pagtos = pagosAnotados(h);
  if(ent > 0) pagtos = [...pagtos, { d: new Date(($('vEntData').value || hojeDia()) + 'T12:00').toISOString(), v: ent / 100, f: $('vEntForma').value }].sort((a, b) => Date.parse(a.d) - Date.parse(b.d));
  h.parc = { d: (h.parc && h.parc.d) || hojeDia(), base: (parcTela.base + ent) / 100, itens: ordem.map(x => ({ id: x.id, v: x.v / 100, d: x.d })) };
  $('dlgParc').close();
  mudarPagamentos(h, pagtos);
}

/* ---- Receber uma parcela / corrigir um pagamento ---- */
function abrirRecebimento(id, parcId, indice = null){
  const h = historico.find(x => x.id === id); if(!h) return;
  const x = parcelasDe(h).find(p => p.id === parcId), velho = indice == null ? null : pagosAnotados(h)[indice];
  if(!x && !velho) return;
  parcTela = { modo: 'receber', id, parcId, velho: velho && JSON.stringify(velho), indice };
  const forma = velho ? velho.f : grupoPag(Number(h.pag)) === 'din' ? 'din' : 'pix';
  $('vTitulo').textContent = velho ? 'Corrigir pagamento' : 'Receber pagamento';
  $('vCorpo').innerHTML = `<p class="ajuda" style="font-size:14px">${escapeHtml(h.cliente)}${x ? ` · ${x.nome} · vence ${diaBR(x.data)}` : ''} · falta no pedido: ${cliReais(faltaCent(h))}</p>
    <div class="grid2"><div class="campo"><label for="vRecValor">Valor pago (R$)</label><input type="text" inputmode="decimal" id="vRecValor" value="${valorBR(velho ? centavos(velho.v) : x.falta)}"></div>
      <div class="campo"><label for="vRecData">Data do pagamento</label><input type="date" id="vRecData" value="${velho ? diaTxt(new Date(velho.d)) : hojeDia()}"></div>
      <div class="campo"><label for="vRecForma">Forma de pagamento</label><select id="vRecForma">${['pix', 'din', 'cartao'].map(f => `<option value="${f}" ${f === forma ? 'selected' : ''}>${NOME_FORMA[f]}</option>`).join('')}</select></div>
      <div class="campo" id="vRecCaiuCx" ${forma === 'cartao' ? '' : 'hidden'}><label for="vRecCaiu">Valor que caiu (opcional)</label><input type="text" inputmode="decimal" id="vRecCaiu" value="${velho && velho.c != null ? valorBR(centavos(velho.c)) : ''}"></div></div>
    ${velho ? '' : '<p class="ajuda">Pode ser menos (pagamento parcial) ou mais que a parcela: o que passar abate as outras parcelas em aberto.</p>'}
    <div class="erro" id="vErro" role="alert"></div>
    <div class="p-botoes">${velho ? '<button type="button" class="btn btn-excluir" data-vp="desfazer">Desfazer pagamento</button>' : ''}
      <button type="button" class="btn btn-ghost" data-vp="cancelar">Cancelar</button><button type="button" class="btn btn-primary" data-vp="confirmar">${velho ? 'Salvar' : 'Confirmar recebimento'}</button></div>`;
  if(!$('dlgParc').open) $('dlgParc').showModal();
  $('dlgParc').scrollTop = 0;
}
function pagamentoDaTela(h){   // o mesmo pagamento, mesmo se a lista mudou no meio
  const i = pagosAnotados(h).findIndex((p, n) => n === parcTela.indice && JSON.stringify(p) === parcTela.velho);
  return i >= 0 ? i : pagosAnotados(h).findIndex(p => JSON.stringify(p) === parcTela.velho);
}
function confirmarRecebimento(){
  const h = historico.find(x => x.id === parcTela.id), erro = t => { $('vErro').textContent = t; };
  if(!h) return erro('Não achei mais este pedido.');
  const v = lerValor($('vRecValor').value), f = $('vRecForma').value, dia = $('vRecData').value;
  if(!(centavos(v) > 0)) return erro('Digite o valor pago, por exemplo 50 ou 75,50.');
  if(!dia) return erro('Escolha a data do pagamento.');
  const lista = [...pagosAnotados(h)], i = parcTela.velho ? pagamentoDaTela(h) : -1;
  if(parcTela.velho && i < 0) return erro('Este pagamento mudou em outro aparelho. Feche e abra de novo.');
  const cabe = faltaCent(h) + (i >= 0 ? centavos(lista[i].v) : 0);
  if(centavos(v) > cabe) return erro(`O valor passa do que falta no pedido (${cliReais(cabe)}).`);
  const novo = { d: new Date(dia + 'T12:00').toISOString(), v, f }, marca = parcTela.velho ? lista[i].p : parcTela.parcId;
  if(marca && marca !== 'entrada') novo.p = marca;
  if(f === 'cartao' && $('vRecCaiu').value.trim()){
    const c = lerValor($('vRecCaiu').value);
    if(!(c > 0) || c > v) return erro('O valor que caiu tem que ser maior que zero e não pode passar do valor pago.');
    novo.c = c;
  }
  if(i >= 0) lista[i] = novo; else lista.push(novo);
  $('dlgParc').close();
  mudarPagamentos(h, lista.sort((a, b) => Date.parse(a.d) - Date.parse(b.d)));
}
function cliquePlano(e){
  const b = e.target.closest('[data-vp]'); if(!b) return;
  const a = b.dataset.vp, h = historico.find(x => x.id === parcTela.id);
  if(a === 'cancelar') return $('dlgParc').close();
  if(a === 'gerar') return gerarParcelas();
  if(a === 'acertar') return acertarDiferenca();
  if(a === 'salvar') return salvarPlano();
  if(a === 'confirmar') return confirmarRecebimento();
  if(a === 'menos'){ parcTela.linhas.splice(Number(b.dataset.i), 1); return renderLinhasPlano(); }
  if(a === 'mais'){ parcTela.linhas.push({ id: novoIdParc(), v: Math.max(0, precisaSomar() - somaC(parcTela.linhas, x => x.v || 0)), d: proximaData(), pago: 0 }); return renderLinhasPlano(); }
  if(!h) return;
  if(a === 'tirar'){
    if(!confirm(`Tirar as parcelas do pedido de ${h.cliente}?\n\nOs pagamentos já anotados continuam. O que falta (${cliReais(faltaCent(h))}) fica sem vencimento e não gera mais avisos.`)) return;
    h.pago = corDoPlano(h); h.parc = null; $('dlgParc').close(); return mudarPagamentos(h, pagosAnotados(h));
  }
  if(a === 'desfazer'){
    const i = pagamentoDaTela(h), p = pagosAnotados(h)[i];
    if(!p){ $('vErro').textContent = 'Este pagamento mudou em outro aparelho. Feche e abra de novo.'; return; }
    if(!confirm(`Desfazer o pagamento de ${reais(p.v)}?\n\nEsse valor volta a ficar em aberto.`)) return;
    $('dlgParc').close(); return mudarPagamentos(h, h.pagtos.filter((x, n) => n !== i));
  }
}

/* ---- Painel de vencimentos e sininho ---- */
function renderSino(){
  const l = todasParcelas().filter(ehAviso), atras = l.filter(x => x.sit === 'atrasada').length, hoje = l.filter(x => x.sit === 'hoje').length;
  $('vSinoNum').textContent = l.length > 99 ? '99+' : l.length; $('vSinoNum').hidden = !l.length;
  const t = l.length ? `Avisos: ${atras} em atraso, ${hoje} vencem hoje, ${l.length - atras - hoje} nos próximos ${VENC_AVISO_DIAS} dias` : 'Nenhum aviso de vencimento';
  $('btnSino').title = t; $('btnSino').setAttribute('aria-label', t);
}
function renderVencimentos(){
  const todas = todasParcelas(), ab = todas.filter(x => x.falta), mes = hojeDia().slice(0, 7), indice = indiceNomes();
  const sem = historico.filter(h => h.estado === 'fechado' && !temPlano(h) && faltaCent(h) > 0);
  const falta = l => somaC(l, x => x.falta), passa = {
    avisos: ehAviso, aberto: x => x.falta > 0, atrasadas: x => x.sit === 'atrasada', hoje: x => x.sit === 'hoje',
    d3: x => x.falta > 0 && x.dias >= 1 && x.dias <= 3, d7: x => x.falta > 0 && x.dias >= 1 && x.dias <= 7, pagas: x => x.sit === 'paga',
  };
  const recebido = somaC(historico.filter(h => h.estado !== 'desfeito').flatMap(pagamentosDe).filter(p => mesDaData(p.d) === mes), p => centavos(p.v));
  const cartao = (t, c, sub, f) => f ? `<button type="button" data-vf="${f}" aria-pressed="${vencFiltro === f}"><span>${t}</span><b>${c}</b><small>${sub}</small></button>` : `<div><span>${t}</span><b>${c}</b><small>${sub}</small></div>`;
  const qtd = l => `${l.length} ${l.length === 1 ? 'parcela' : 'parcelas'}`, com = f => { const l = ab.filter(passa[f]); return [cliReais(falta(l)), qtd(l), f]; };
  const noMes = ab.filter(x => x.data.startsWith(mes)), depois = ab.filter(x => x.data.slice(0, 7) > mes);
  $('vCartoes').innerHTML = cartao('Em atraso', ...com('atrasadas')) + cartao('Vence hoje', ...com('hoje')) + cartao('Próximos 3 dias', ...com('d3')) + cartao('Próximos 7 dias', ...com('d7'))
    + cartao('A receber neste mês', cliReais(falta(noMes)), qtd(noMes)) + cartao('Recebido neste mês', cliReais(recebido), 'todas as vendas')
    + cartao('A receber nos próximos meses', cliReais(falta(depois)), qtd(depois)) + cartao('Sem vencimento', cliReais(somaC(sem, faltaCent)), `${sem.length} ${sem.length === 1 ? 'pedido' : 'pedidos'}`, 'sem');
  $('vFiltros').innerHTML = VENC_FILTROS.map(([v, t]) => `<button type="button" data-vf="${v}" aria-pressed="${v === vencFiltro}">${t}</button>`).join('');
  const per = $('vPeriodo').value, meses = [...new Set((vencFiltro === 'sem' ? sem.map(mesDe) : todas.map(x => x.data.slice(0, 7))))].sort();
  $('vPeriodo').innerHTML = '<option value="">Todos os meses</option>' + meses.map(m => `<option value="${m}">${escapeHtml(nomeMes(m))}</option>`).join('');
  $('vPeriodo').value = meses.includes(per) ? per : '';
  const p = $('vPeriodo').value, q = chaveNome($('vBusca').value), acha = (h, cli) => !q || q.split(' ').every(w => chaveNome(cli + ' ' + h.cliente).includes(w));
  $('vStatus').textContent = nuvem === 'erro' ? 'Não consegui atualizar agora. Mostrando o que está guardado neste aparelho.' : '';
  if(vencFiltro === 'sem'){
    const l = sem.map(h => ({ h, cli: nomeNaFicha(h, indice) })).filter(x => acha(x.h, x.cli) && (!p || mesDe(x.h) === p));
    $('vResumo').innerHTML = `<span>${l.length} ${l.length === 1 ? 'pedido' : 'pedidos'} com saldo e sem data para receber</span><b>${cliReais(somaC(l, x => faltaCent(x.h)))}</b>`;
    $('vLista').innerHTML = l.map(({ h, cli }) => `<div class="v-linha"><div><b>${escapeHtml(cli)}</b><span>Pedido de ${new Date(h.criado).toLocaleDateString('pt-BR')}</span><small>Pagou ${cliReais(pagoCent(h))} de ${cliReais(devidoCent(h))}</small></div>
      <b class="v-valor">${cliReais(faltaCent(h))}</b><div class="v-bt"><button type="button" class="btn btn-primary btn-sm" data-vc="plano" data-ped="${escapeHtml(h.id)}">Cadastrar vencimento</button><button type="button" class="btn btn-ghost btn-sm" data-vc="pedido" data-ped="${escapeHtml(h.id)}">Ver pedido</button></div></div>`).join('') || '<p class="p-vazio">Nenhum pedido com saldo sem vencimento.</p>';
    return;
  }
  const l = todas.filter(x => passa[vencFiltro](x) && acha(x.h, x.cli) && (!p || x.data.startsWith(p)));
  $('vResumo').innerHTML = `<span>${qtd(l)}</span><b>${cliReais(somaC(l, x => vencFiltro === 'pagas' ? x.v : x.falta))}</b>`;
  $('vLista').innerHTML = l.map(x => linhaParcela(x.h, x, { cli: x.cli })).join('') || `<p class="p-vazio">${todas.length ? 'Nenhuma parcela aqui.' : 'Nenhuma parcela cadastrada ainda. Abra um pedido no histórico e toque em "Cadastrar parcelas ou vencimento".'}</p>`;
}
function abrirVencimentos(filtro){
  vencFiltro = filtro; $('vBusca').value = ''; $('vPeriodo').value = '';
  renderVencimentos(); $('dlgVenc').showModal(); $('dlgVenc').scrollTop = 0;
  if(filtro === 'avisos') $('vFiltros').scrollIntoView({ block: 'start' });   // o sininho vai direto à lista
  sincronizarHistorico();
}
// Qualquer mudança em pedido ou pagamento passa por aqui (chamada no fim de renderHistorico)
function vencimentosMudaram(){
  renderSino();
  if($('dlgVenc').open) renderVencimentos();
  if($('dlgClientes').open && cliTela.modo === 'ficha') renderFicha();
}

/* ---- Na ficha da cliente ---- */
function blocoFichaVencimentos(pedidos){
  const ab = pedidos.flatMap(h => parcelasDe(h).filter(x => x.falta).map(x => ({ h, x }))).sort((a, b) => a.x.data.localeCompare(b.x.data));
  const grupo = (t, l) => l.length ? `<h4>${t} (${l.length}) · ${cliReais(somaC(l, i => i.x.falta))}</h4>${l.map(i => linhaParcela(i.h, i.x)).join('')}` : '';
  const pg = pedidos.flatMap(h => pagamentosDe(h).map(p => ({ h, p }))).sort((a, b) => Date.parse(b.p.d) - Date.parse(a.p.d));
  return grupo('Parcelas atrasadas', ab.filter(i => i.x.sit === 'atrasada')) + grupo('Próximos vencimentos', ab.filter(i => i.x.sit !== 'atrasada'))
    + (pg.length ? `<details class="h-fech" style="margin-top:16px"><summary>Histórico de pagamentos (${pg.length})</summary><div class="c-info">${pg.map(({ h, p }) =>
      `<div><span>${new Date(p.d).toLocaleDateString('pt-BR')} · ${NOME_FORMA[p.f] || 'Sem forma'} · pedido de ${new Date(h.criado).toLocaleDateString('pt-BR')}</span><b>${reais(p.v)}</b></div>`).join('')}</div></details>` : '');
}

function iniciarVencimentos(){
  $('btnAbrirVenc').addEventListener('click', () => abrirVencimentos('aberto'));
  $('btnSino').addEventListener('click', () => abrirVencimentos('avisos'));
  $('btnFecharVenc').addEventListener('click', () => $('dlgVenc').close());
  $('btnFecharParc').addEventListener('click', () => $('dlgParc').close());
  $('dlgVenc').addEventListener('click', e => { const b = e.target.closest('[data-vf]'); if(b){ vencFiltro = b.dataset.vf; renderVencimentos(); } });
  $('vBusca').addEventListener('input', renderVencimentos);
  $('vPeriodo').addEventListener('change', renderVencimentos);
  $('dlgParc').addEventListener('click', cliquePlano);
  $('dlgParc').addEventListener('input', e => {
    const c = e.target.dataset.campo;
    if(!c){ if(e.target.id === 'vEntrada') gerarParcelas(); return; }
    const x = parcTela.linhas[e.target.dataset.i];
    if(c === 'd') x.d = e.target.value; else{ x.v = centavos(lerValor(e.target.value) || 0); parcTela.mexida = x; }
    $('vErro').textContent = ''; renderSomaPlano();
  });
  $('dlgParc').addEventListener('change', e => {
    if(parcTela.novo && (e.target.id === 'vQtd' || e.target.id === 'vPrim')) gerarParcelas();
    if(e.target.id === 'vRecForma') $('vRecCaiuCx').hidden = e.target.value !== 'cartao';
  });
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-vc]'); if(!b) return;
    const { vc, ped, parc } = b.dataset, h = historico.find(x => x.id === ped); if(!h) return;
    if(vc === 'plano') return abrirPlano(ped);
    if(vc === 'pedido') return abrirPedidoNoHistorico(ped);
    if(vc === 'receber') return abrirRecebimento(ped, parc);
    if(vc === 'corrigir') return abrirRecebimento(ped, null, Number(b.dataset.i));
    const x = parcelasDe(h).find(p => p.id === parc);
    if(vc === 'lembrete' && x) abrirLembrete(h, x);
  });
  document.addEventListener('visibilitychange', () => { if(!document.hidden) vencimentosMudaram(); });   // o dia pode ter virado
  renderSino();
}
