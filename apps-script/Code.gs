/**
 * Code.gs — ponte entre o Painel de Parcerias (site) e esta planilha.
 * Versão 2 (24/11/2026): login seguro, status dos registros, editar/excluir,
 * proposta perdida, coluna de unidade e meta de VGV.
 * Versão 2.1 (29/11/2026): acesso de Gerente de Produto (papel "gp").
 *   - Na aba Login, coluna E = produtos do GP, separados por vírgula
 *     (ex.: "Esquina, Uapé, 155, 177"). O Diretor preenche isso pelo Painel.
 *   - O GP só recebe visitas e treinos no stand dos produtos dele, SEM a
 *     observação do gerente e sem valores. Ele marca o que aconteceu e pode
 *     escrever uma observação dele.
 *   - A validação do GP fica nas colunas Q, R e S da aba Registro e só é
 *     entregue ao Diretor. O gerente nunca recebe esses campos.
 *
 * COMO ATUALIZAR (a URL continua a mesma):
 *   1. Planilha "registro_parcerias" > Extensões > Apps Script.
 *   2. Abra o arquivo Código.gs (ou Code.gs), apague tudo e cole este conteúdo.
 *   3. Salvar (disquete).
 *   4. Implantar > Gerenciar implantações > lápis (editar) > Versão: "Nova versão" > Implantar.
 *   5. Se o Google pedir autorização de novo, aceite.
 *   IMPORTANTE: suba o site novo (GitHub) logo em seguida — o site antigo não
 *   conversa com este código, e vice-versa.
 *
 * O QUE MUDOU NA SEGURANÇA
 *   - Não existe mais "token" no site. Cada pessoa entra com nome + senha e
 *     recebe uma sessão própria (válida por 30 dias), guardada só no
 *     navegador dela. Tudo que lê ou grava dado exige essa sessão.
 *   - A senha é conferida AQUI, no servidor. O site nunca mais recebe a lista
 *     de senhas.
 *   - As senhas ficam embaralhadas (hash) na aba Login. As que ainda estão
 *     abertas são embaralhadas sozinhas no primeiro login de cada pessoa.
 *   - 5 senhas erradas seguidas bloqueiam aquele login por 15 minutos.
 *   - Trocar a senha de alguém (ou remover a pessoa) derruba as sessões dela.
 *   - Gerente só lê e mexe nos próprios registros e corretores. Cadastro de
 *     gerente, senhas e metas: só o Diretor.
 */

var SHEET_REGISTRO = "Registro";
var SHEET_LOGIN = "Login";
var SHEET_METAS = "Metas";

// A..P — L = proposta convertida; M = status; N = motivo; O = unidade; P = editado em
var REGISTRO_LAST_COL = 16;
var CAB_NOVAS = ["Status", "Motivo", "Unidade", "Editado em"]; // M..P
var COLS_GP = 19; // Q = validação do GP · R = observação do GP · S = quem validou e quando
var CAB_GP = ["Validação GP", "Obs GP", "Validado por"];
var COL_ATUALIZ = 20; // T = histórico de tratativas da proposta, uma linha por atualização: "aaaa-mm-dd hh:mm · Nome · texto"
var CAB_ATUALIZ = "Atualizações da proposta";
var COL_PROX = 21; // U = próxima ação da proposta
var COL_ACOMP = 22; // V = data de acompanhamento (yyyy-mm-dd)
var CAB_PROX = ["Próxima ação", "Data acompanhamento"];
var COL_ATRASO = 23; // W = atrasoDesde: primeiro vencimento do acompanhamento; remarcar não limpa
var COL_ORIGEM = 24; // X = atividade de origem (criadoEm), só criação, só proposta
var VALIDACOES_GP = { ok: 1, acompanhou: 1, sozinho: 1, naoteve: 1 };
var TIPOS_VALIDOS = {
  "Visitas - Visita": 1, "Visitas - Retorno": 1,
  "Treinamento - Em Stand": 1, "Treinamento - Em Imobiliária": 1,
  "Treinamento - Plantão no stand": 1, "Treinamento - Visita a imobiliária": 1,
  "Treinamento - Apresentação de produto no stand": 1, "Treinamento - Apresentação de produto na imobiliária": 1,
  "Venda - Proposta": 1, "Venda - Venda": 1, "Parceiros - Contato": 1, "Parceiros - Tentativa": 1
};
var STATUS_VALIDOS = { "Agendado": 1, "Realizado": 1, "Cancelado": 1, "Em negociação": 1, "Perdida": 1, "": 1 };
var PRIMEIRA_VALIDOS = { "Primeira vez": 1, "Recorrente": 1, "": 1 };

var SESSAO_DIAS = 30;
var MAX_ERROS = 5;
var BLOQUEIO_SEG = 15 * 60;

var SPREADSHEET_ID_CADASTROS = "1lUNZucpsOP_-VStslqJQr4pqUlnLQ3R-wzhpBOfPeik";
var SHEET_CADASTROS = "Cadastros";

/* =================== entrada =================== */

function doGet(e) {
  return responder_(function () {
    var p = e.parameter || {};
    if (p.action === "listLogins") {
      // M-04 (auditoria 18/12): público = id/nome/papel (tela de login);
      // com sessão válida = lista completa (produtos do GP p/ Gerentes/GP).
      if (p.sess) { exigirSessao_(p.sess); return listLogins_(); }
      return listLoginsPublico_();
    }
    var u = exigirSessao_(p.sess);
    if (p.action === "me") return { id: u.id, nome: u.nome, papel: u.papel };
    if (p.action === "listEntriesGP") return listEntriesGP_(u);
    if (u.papel === "gp") falha_("proibido", "Gerente de Produto só vê a própria lista");
    if (p.action === "listEntries") return listEntries_(podeVer_(u, p.gerenteId), u.papel === "diretor");
    if (p.action === "getMetas") return getMetas_();
    if (p.action === "ticketMedio") return ticketMedio_();
    if (p.action === "listCorretores") return listCorretores_(u.papel === "diretor" ? p.gerenteId : u.id);
    return { error: "unknown action" };
  });
}

function doPost(e) {
  return responder_(function () {
    var b = JSON.parse((e.postData && e.postData.contents) || "{}");
    if (b.action === "login") return login_(b.id, b.senha);
    if (b.action === "setupDiretor") return setupDiretor_(b.senha);
    var u = exigirSessao_(b.sess);
    if (b.action === "logout") return logout_(b.sess);
    if (b.action === "validarGP") return validarGP_(u, b.gerenteId, b.id, b.valor, b.obs);
    if (u.papel === "gp") falha_("proibido", "Gerente de Produto só valida");
    if (b.action === "addEntry") return addEntry_(podeVer_(u, b.gerenteId), b.entry);
    if (b.action === "updateEntry") return updateEntry_(podeVer_(u, b.gerenteId), b.id, b.patch, u);
    if (b.action === "deleteEntry") return deleteEntry_(podeVer_(u, b.gerenteId), b.id);
    if (b.action === "atualizarProposta") return atualizarProposta_(podeVer_(u, b.gerenteId), b.id, b.texto, u, b.proximaAcao, b.dataAcomp);
    exigirDiretor_(u);
    if (b.action === "setLogin") return setLogin_(b.id, b.data);
    if (b.action === "updateLogin") return updateLogin_(b.id, b.patch);
    if (b.action === "deleteLogin") return deleteLogin_(b.id, u);
    if (b.action === "setMetas") return setMetas_(b.metas);
    return { error: "unknown action" };
  });
}

function responder_(fn) {
  var out;
  try { out = fn(); }
  catch (err) { out = { error: (err && err.code) || "interno", msg: String(err && err.message || err) }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}
function falha_(code, msg) { var e = new Error(msg || code); e.code = code; throw e; }
function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }

/* =================== senhas =================== */

function hex_(bytes) {
  return bytes.map(function (b) { return ((b + 256) % 256).toString(16); })
    .map(function (h) { return h.length === 1 ? "0" + h : h; }).join("");
}
function hashSenha_(senha, sal) {
  var h = String(senha);
  for (var i = 0; i < 200; i++) {
    h = hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, sal + "|" + h, Utilities.Charset.UTF_8));
  }
  return h;
}
function novaSenhaGuardada_(senha) {
  var sal = Utilities.getUuid().replace(/-/g, "").slice(0, 16);
  return "h1$" + sal + "$" + hashSenha_(senha, sal);
}
function senhaConfere_(guardada, digitada) {
  guardada = String(guardada || "");
  if (guardada.indexOf("h1$") === 0) {
    var partes = guardada.split("$");
    return hashSenha_(digitada, partes[1]) === partes[2];
  }
  return guardada !== "" && guardada === String(digitada); // senha antiga, ainda aberta
}

/* =================== sessões =================== */

function props_() { return PropertiesService.getScriptProperties(); }
function versaoLogin_(id) { return Number(props_().getProperty("v_" + id) || 0); }
function derrubarSessoes_(id) { props_().setProperty("v_" + id, String(versaoLogin_(id) + 1)); }

function criarSessao_(u) {
  var token = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
  var dias = u.papel === "diretor" ? 7 : SESSAO_DIAS;
  var dado = { id: u.id, exp: Date.now() + dias * 864e5, v: versaoLogin_(u.id) };
  props_().setProperty("s_" + token, JSON.stringify(dado));
  return token;
}
function exigirSessao_(token) {
  if (!token) falha_("auth", "sem sessão");
  var raw = props_().getProperty("s_" + token);
  if (!raw) falha_("auth", "sessão inválida");
  var s = JSON.parse(raw);
  if (s.exp < Date.now() || s.v !== versaoLogin_(s.id)) { props_().deleteProperty("s_" + token); falha_("auth", "sessão expirada"); }
  var u = acharLogin_(s.id);
  if (!u) { props_().deleteProperty("s_" + token); falha_("auth", "login removido"); }
  // renova a validade a cada uso (no máximo 1 gravação por dia)
  var diasSessao = u.papel === "diretor" ? 7 : SESSAO_DIAS;
  if (s.exp - Date.now() < (diasSessao - 1) * 864e5) {
    s.exp = Date.now() + diasSessao * 864e5;
    props_().setProperty("s_" + token, JSON.stringify(s));
  }
  return u;
}
function exigirDiretor_(u) { if (u.papel !== "diretor") falha_("proibido", "só o Diretor"); }
function podeVer_(u, gerenteId) {
  if (u.papel === "diretor") return String(gerenteId || "");
  if (u.papel !== "gerente") falha_("proibido", "acesso só de leitura");
  if (String(gerenteId) !== String(u.id)) falha_("proibido", "gerente só acessa os próprios registros");
  return u.id;
}
function limparSessoesVencidas_() {
  var todas = props_().getProperties(), agora = Date.now();
  Object.keys(todas).forEach(function (k) {
    if (k.indexOf("s_") !== 0) return;
    try { if (JSON.parse(todas[k]).exp < agora) props_().deleteProperty(k); } catch (e) { props_().deleteProperty(k); }
  });
}

function login_(id, senha) {
  var cache = CacheService.getScriptCache();
  var chave = "erros_" + id;
  // Bloqueio clássico: após MAX_ERROS, recusa antes do lock e antes de
  // conferir a senha — mesmo com a senha certa — até o contador expirar
  // (BLOQUEIO_SEG). Sem sleep: espera fora do lock permitiria tentativas
  // em paralelo sem limite. O bloqueio só impede login novo; quem já está
  // logado segue com a sessão válida.
  if (Number(cache.get(chave) || 0) >= MAX_ERROS)
    falha_("bloqueado", "muitas tentativas. Aguarde 15 minutos.");
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var erros = Number(cache.get(chave) || 0);
    if (erros >= MAX_ERROS) falha_("bloqueado", "muitas tentativas. Aguarde 15 minutos.");
    var sh = ss_().getSheetByName(SHEET_LOGIN);
    var row = acharLinhaLogin_(sh, id);
    var linha = row === -1 ? null : sh.getRange(row, 1, 1, 4).getValues()[0];
    if (!linha || !senhaConfere_(linha[2], senha)) {
      cache.put(chave, String(erros + 1), BLOQUEIO_SEG);
      falha_("senha", "nome ou senha incorretos");
    }
    cache.remove(chave);
    if (String(linha[2]).indexOf("h1$") !== 0) sh.getRange(row, 3).setValue(novaSenhaGuardada_(senha)); // embaralha a senha antiga
    if (Math.random() < 0.1) limparSessoesVencidas_();
    var u = { id: String(linha[0]), nome: String(linha[1] || ""), papel: String(linha[3] || "") };
    return { ok: true, sess: criarSessao_(u), id: u.id, nome: u.nome, papel: u.papel };
  } finally { lock.releaseLock(); }
}
function logout_(token) { props_().deleteProperty("s_" + token); return { ok: true }; }

function setupDiretor_(senha) {
  if (!senha || String(senha).length < 8) falha_("dados", "senha precisa de pelo menos 8 caracteres");
  var temDiretor = listLogins_().some(function (l) { return l.papel === "diretor"; });
  if (temDiretor) falha_("proibido", "já existe Diretor");
  return setLogin_("diretor", { nome: "Diretor", senha: senha, papel: "diretor" });
}

/* =================== Login (aba) =================== */

function listLogins_() {
  var sh = ss_().getSheetByName(SHEET_LOGIN);
  var lastRow = sh.getLastRow();
  if (lastRow < 2) return [];
  return sh.getRange(2, 1, lastRow - 1, 5).getValues()
    .filter(function (r) { return r[0]; })
    .map(function (r) {
      var l = { id: String(r[0]), nome: String(r[1] || ""), papel: String(r[3] || "") };
      if (l.papel === "gp") l.produtos = String(r[4] || "").split(",").map(function (x) { return x.trim(); }).filter(String);
      return l;
    });
}
function listLoginsPublico_() {
  return listLogins_().map(function (l) { return { id: l.id, nome: l.nome, papel: l.papel }; });
}
function acharLogin_(id) {
  var l = listLogins_().filter(function (x) { return x.id === String(id); });
  return l[0] || null;
}
function acharLinhaLogin_(sh, id) {
  var lastRow = sh.getLastRow();
  if (lastRow < 2) return -1;
  var ids = sh.getRange(2, 1, lastRow - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(id)) return i + 2;
  return -1;
}
function setLogin_(id, data) {
  if (!id || !data || !data.nome) falha_("dados", "faltam dados");
  var sh = ss_().getSheetByName(SHEET_LOGIN);
  var row = acharLinhaLogin_(sh, id);
  if (row === -1) row = Math.max(2, sh.getLastRow() + 1);
  if (data.senha && String(data.senha).length < 8) falha_("dados", "senha precisa de pelo menos 8 caracteres");
  var senhaG = data.senha ? novaSenhaGuardada_(data.senha) : (row <= sh.getLastRow() ? sh.getRange(row, 3).getValue() : "");
  sh.getRange(row, 1, 1, 4).setValues([[id, data.nome, senhaG, data.papel || "gerente"]]);
  sh.getRange(row, 5).setValue(data.papel === "gp" ? produtosTexto_(data.produtos) : "");
  if (data.senha) derrubarSessoes_(id);
  return { ok: true };
}
function updateLogin_(id, patch) {
  var sh = ss_().getSheetByName(SHEET_LOGIN);
  var row = acharLinhaLogin_(sh, id);
  if (row === -1) falha_("dados", "login não encontrado");
  var cur = sh.getRange(row, 1, 1, 4).getValues()[0];
  var nome = patch && patch.nome ? patch.nome : cur[1];
  var papel = patch && patch.papel ? patch.papel : cur[3];
  if (patch && patch.senha && String(patch.senha).length < 8) falha_("dados", "senha precisa de pelo menos 8 caracteres");
  var senhaG = patch && patch.senha ? novaSenhaGuardada_(patch.senha) : cur[2];
  sh.getRange(row, 1, 1, 4).setValues([[id, nome, senhaG, papel]]);
  if (patch && patch.produtos !== undefined) sh.getRange(row, 5).setValue(produtosTexto_(patch.produtos));
  if (patch && patch.senha) derrubarSessoes_(id);
  return { ok: true };
}
function produtosTexto_(p) {
  if (Array.isArray(p)) return p.map(function (x) { return String(x).trim(); }).filter(String).join(", ");
  return String(p || "");
}
function deleteLogin_(id, u) {
  if (String(id) === String(u.id)) falha_("proibido", "o Diretor não pode remover a si mesmo");
  var sh = ss_().getSheetByName(SHEET_LOGIN);
  var row = acharLinhaLogin_(sh, id);
  if (row === -1) falha_("dados", "login não encontrado");
  sh.deleteRow(row);
  derrubarSessoes_(id);
  return { ok: true };
}

/* =================== Registro =================== */

function abaRegistro_() {
  var sh = ss_().getSheetByName(SHEET_REGISTRO);
  if (sh.getMaxColumns() < REGISTRO_LAST_COL) sh.insertColumnsAfter(sh.getMaxColumns(), REGISTRO_LAST_COL - sh.getMaxColumns());
  var cab = sh.getRange(1, 13, 1, 4).getValues()[0];
  if (cab.join("") === "") sh.getRange(1, 13, 1, 4).setValues([CAB_NOVAS]);
  if (sh.getMaxColumns() < COLS_GP) sh.insertColumnsAfter(sh.getMaxColumns(), COLS_GP - sh.getMaxColumns());
  if (sh.getRange(1, 17, 1, 3).getValues()[0].join("") === "") sh.getRange(1, 17, 1, 3).setValues([CAB_GP]);
  if (sh.getMaxColumns() < COL_ATUALIZ) sh.insertColumnsAfter(sh.getMaxColumns(), COL_ATUALIZ - sh.getMaxColumns());
  if (sh.getRange(1, COL_ATUALIZ).getValue() === "") sh.getRange(1, COL_ATUALIZ).setValue(CAB_ATUALIZ);
  if (sh.getMaxColumns() < COL_ACOMP) sh.insertColumnsAfter(sh.getMaxColumns(), COL_ACOMP - sh.getMaxColumns());
  if (sh.getRange(1, COL_PROX, 1, 2).getValues()[0].join("") === "") sh.getRange(1, COL_PROX, 1, 2).setValues([CAB_PROX]);
  if (sh.getMaxColumns() < COL_ATRASO) sh.insertColumnsAfter(sh.getMaxColumns(), COL_ATRASO - sh.getMaxColumns());
  if (sh.getRange(1, COL_ATRASO).getValue() === "") sh.getRange(1, COL_ATRASO).setValue("Atraso desde");
  if (sh.getMaxColumns() < COL_ORIGEM) sh.insertColumnsAfter(sh.getMaxColumns(), COL_ORIGEM - sh.getMaxColumns());
  if (sh.getRange(1, COL_ORIGEM).getValue() === "") sh.getRange(1, COL_ORIGEM).setValue("Atividade de origem");
  return sh;
}
function proximaLinhaVazia_(sh) {
  var max = sh.getMaxRows();
  var colA = sh.getRange(2, 1, max - 1, 1).getValues();
  for (var i = 0; i < colA.length; i++) if (!colA[i][0]) return i + 2;
  sh.insertRowAfter(max);
  return max + 1;
}
function pilarDoTipo_(tipo) { var i = String(tipo || "").indexOf(" - "); return i === -1 ? String(tipo || "") : tipo.substring(0, i); }
function nomeDoLogin_(id) { var u = acharLogin_(id); return u ? u.nome : id; }
function vgvCelula_(v) { return (v === undefined || v === null || v === "") ? "" : Number(v); }
function dataCelula_(iso) { return iso ? new Date(iso + "T00:00:00") : ""; }

function textoSeguro_(v, max) {
  var t = String(v == null ? "" : v).slice(0, max || 1000);
  // Neutraliza fórmula no Sheets/CSV: célula de texto nunca vira =,+,-,@.
  if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
  return t;
}
function validarData_(iso) {
  iso = String(iso || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) falha_("dados", "data inválida");
  var p = iso.split("-"), d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
  if (d.getUTCFullYear() !== +p[0] || d.getUTCMonth() !== +p[1] - 1 || d.getUTCDate() !== +p[2])
    falha_("dados", "data inválida");
  return iso;
}
function validarVgv_(tipo, v) {
  if (tipo !== "Venda - Proposta" && tipo !== "Venda - Venda") return "";
  var n = Number(v);
  if (!isFinite(n) || n <= 0 || n > 1000000000) falha_("dados", "VGV inválido");
  return Math.round(n * 100) / 100;
}
// Auditoria 18/12 (C-01): status precisa combinar com o tipo — proposta
// nunca vira Cancelado, venda/contato não têm status, visita/treino não
// viram Perdida. Fecha a porta da API direta e da edição manual.
function validarStatusTipo_(tipo, status) {
  var st = String(status || "");
  if (!st) return;
  var pilar = pilarDoTipo_(tipo);
  var ok = tipo === "Venda - Proposta" ? (st === "Em negociação" || st === "Perdida")
    : (pilar === "Visitas" || pilar === "Treinamento") ? (st === "Agendado" || st === "Realizado" || st === "Cancelado")
    : false;
  if (!ok) falha_("dados", "status " + st + " não combina com " + tipo);
}
function validarEntrada_(entry, parcial) {
  entry = entry || {};
  if (!parcial || entry.tipo !== undefined) {
    if (!TIPOS_VALIDOS[String(entry.tipo || "")]) falha_("dados", "tipo inválido");
  }
  if (!parcial || entry.data !== undefined) validarData_(entry.data);
  if (entry.status !== undefined && !STATUS_VALIDOS[String(entry.status || "")]) falha_("dados", "status inválido");
  if (entry.tipo !== undefined && entry.status !== undefined) validarStatusTipo_(entry.tipo, entry.status);
  if (entry.primeiraOuRecorrente !== undefined && !PRIMEIRA_VALIDOS[String(entry.primeiraOuRecorrente || "")])
    falha_("dados", "primeira/recorrente inválido");
  if (entry.vgv !== undefined && entry.vgv !== "") validarVgv_(entry.tipo || "Venda - Proposta", entry.vgv);
  ["estoque", "parceiro", "observacao", "motivo", "unidade", "proximaAcao"].forEach(function (k) {
    if (entry[k] !== undefined && String(entry[k]).length > 1000) falha_("dados", k + " muito longo");
  });
  return entry;
}
function idUnicoRegistro_(sh, gerenteId, idCliente) {
  // ID do cliente vira chave de idempotência; se já existe para este gerente,
  // devolve o existente (retry não duplica). Sem ID válido, servidor gera.
  var id = String(idCliente || "").slice(0, 120);
  if (!/^[0-9T:.\-Z#+A-Za-z_]+$/.test(id)) id = new Date().toISOString() + "#" + Utilities.getUuid();
  return id;
}
// Auditoria 18/12 (C-02): uma proposta gera no máximo UMA venda vinculada.
// Dentro do lock, rejeita a segunda conversão (criação e edição).
function garantirPropostaLivre_(sh, gerenteId, propostaId, linhaPropria) {
  var last = sh.getLastRow();
  if (last < 2) return;
  var cols = sh.getRange(2, 5, last - 1, 8).getValues(); // E tipo ... J gerente, K id, L convertidaDe
  for (var i = 0; i < cols.length; i++) {
    if (String(cols[i][0]) === "Venda - Venda" && String(cols[i][5]) === String(gerenteId) && String(cols[i][7]) === String(propostaId) && (i + 2) !== linhaPropria)
      falha_("dados", "esta proposta já virou venda; não dá para vincular outra");
  }
}
// Auditoria 18/12 (A-01/A-03): normaliza data e VGV antigos na leitura,
// igual ao relatório — dd/mm/aaaa vira aaaa-mm-dd e "R$ 2.150.000" vira número.
function dataISO_(d, tz) {
  if (isDateValue_(d)) return Utilities.formatDate(d, tz, "yyyy-MM-dd");
  var t = String(d || "").trim();
  var m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t);
  if (m) return m[3] + "-" + ("0" + m[2]).slice(-2) + "-" + ("0" + m[1]).slice(-2);
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  return m ? m[1] + "-" + m[2] + "-" + m[3] : t;
}
function numeroCelula_(v) {
  if (typeof v === "number") return v;
  var t = String(v || "").replace(/[^\d,.-]/g, "");
  if (!t) return NaN;
  // ponto só é milhar se seguido de exatamente 3 dígitos ("2.150.000");
  // "2150000.50" mantém o ponto decimal. Mesma regra do relatorios.gs.
  t = t.replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".");
  return Number(t);
}
// Reanálise GPT (18/12): vínculo proposta->venda só em registro Venda -
// Venda e só para proposta aberta (não Perdida/Cancelado).
function validarVinculoProposta_(sh, gerenteId, tipoRegistro, propostaId, linhaPropria) {
  if (tipoRegistro !== "Venda - Venda") falha_("dados", "só uma venda pode ser vinculada a uma proposta");
  var linhaProp = acharLinhaRegistro_(sh, gerenteId, propostaId);
  if (linhaProp === -1 || String(sh.getRange(linhaProp, 5).getValue()) !== "Venda - Proposta")
    falha_("dados", "proposta vinculada não encontrada");
  var st = String(sh.getRange(linhaProp, 13).getValue() || "");
  if (st === "Perdida" || st === "Cancelado") falha_("dados", "proposta vinculada não está aberta");
  garantirPropostaLivre_(sh, gerenteId, propostaId, linhaPropria);
}
// Próxima ação + data de acompanhamento (produto, 18/12): proposta em
// negociação exige os dois; data não pode ser passada. Mudar só a data não
// grava na coluna T nem zera os 7 dias (ver atualizarProposta_).
function validarProximaAcao_(proximaAcao, dataAcomp) {
  var txt = String(proximaAcao || "").replace(/\s+/g, " ").trim();
  if (txt.length < 3 || txt.length > 120) falha_("dados", "informe a próxima ação (até 120 caracteres)");
  validarData_(dataAcomp);
  var hoje = Utilities.formatDate(new Date(), ss_().getSpreadsheetTimeZone(), "yyyy-MM-dd");
  if (String(dataAcomp) < hoje) falha_("dados", "data de acompanhamento não pode ser passada");
  return { proximaAcao: txt, dataAcomp: String(dataAcomp) };
}
function addEntry_(gerenteId, entry) {
  if (!gerenteId || !entry || !entry.tipo) falha_("dados", "registro incompleto");
  validarEntrada_(entry, false);
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var sh = abaRegistro_();
    var id = idUnicoRegistro_(sh, gerenteId, entry.criadoEm);
    var existente = acharLinhaRegistro_(sh, gerenteId, id);
    if (existente !== -1) return { ok: true, id: id, duplicado: true };
    if (entry.convertidaDeProposta) {
      validarVinculoProposta_(sh, gerenteId, entry.tipo, entry.convertidaDeProposta, -1);
      var linhaVinc = acharLinhaRegistro_(sh, gerenteId, entry.convertidaDeProposta);
      if (linhaVinc !== -1) sh.getRange(linhaVinc, COL_ATRASO).setValue("");
    }
    var prox = null;
    if (entry.tipo === "Venda - Proposta" && entry.status !== "Perdida") prox = validarProximaAcao_(entry.proximaAcao, entry.dataAcomp);
    if (entry.atividadeOrigem) {
      if (entry.tipo !== "Venda - Proposta") throw new Error("Atividade de origem só em proposta.");
      if (acharLinhaRegistro_(sh, gerenteId, entry.atividadeOrigem) === -1)
        throw new Error("Atividade de origem não encontrada.");
    }
    var row = proximaLinhaVazia_(sh);
    var rng = sh.getRange(row, 1, 1, REGISTRO_LAST_COL);
    rng.setValues([[
      dataCelula_(entry.data), textoSeguro_(nomeDoLogin_(gerenteId), 120), pilarDoTipo_(entry.tipo),
      textoSeguro_(entry.estoque, 120), entry.tipo,
      textoSeguro_(entry.parceiro, 200), entry.primeiraOuRecorrente || "", textoSeguro_(entry.observacao, 1000),
      validarVgv_(entry.tipo, entry.vgv),
      gerenteId, id, textoSeguro_(entry.convertidaDeProposta, 120),
      entry.status || "", textoSeguro_(entry.motivo, 200), textoSeguro_(entry.unidade, 60), ""
    ]]);
    // unidade "0101" continua texto, não vira 101
    sh.getRange(row, 15).setNumberFormat("@");
    if (prox) sh.getRange(row, COL_PROX, 1, 2).setValues([[textoSeguro_(prox.proximaAcao, 120), prox.dataAcomp]]);
    if (entry.atividadeOrigem) sh.getRange(row, COL_ORIGEM).setValue(textoSeguro_(entry.atividadeOrigem, 120));
    return { ok: true, id: id };
  } finally { lock.releaseLock(); }
}

// acha a linha pelo gerente (col. J) + "criado em" (col. K), que é único por registro
function acharLinhaRegistro_(sh, gerenteId, criadoEm) {
  var last = sh.getLastRow();
  if (last < 2) return -1;
  var jk = sh.getRange(2, 10, last - 1, 2).getValues();
  var achadas = [];
  for (var i = 0; i < jk.length; i++) {
    if (String(jk[i][1]) === String(criadoEm) && (!gerenteId || String(jk[i][0]) === String(gerenteId))) achadas.push(i + 2);
  }
  if (achadas.length > 1) falha_("dados", "ID duplicado antigo: corrija a planilha antes de editar este registro");
  return achadas.length ? achadas[0] : -1;
}

var CAMPOS_EDITAVEIS = {
  data: 1, estoque: 4, tipo: 5, parceiro: 6, primeiraOuRecorrente: 7, observacao: 8, vgv: 9,
  convertidaDeProposta: 12, status: 13, motivo: 14, unidade: 15, proximaAcao: 21, dataAcomp: 22
};
function updateEntry_(gerenteId, criadoEm, patch, u) {
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var sh = abaRegistro_();
    validarEntrada_(patch || {}, true);
    var row = acharLinhaRegistro_(sh, gerenteId, criadoEm);
    if (row === -1) falha_("dados", "registro não encontrado");
    if (patch && (patch.tipo !== undefined || patch.status !== undefined)) {
      var tipoAtual = String(sh.getRange(row, 5).getValue() || "");
      var statusAtual = String(sh.getRange(row, 13).getValue() || "");
      validarStatusTipo_(patch.tipo !== undefined ? patch.tipo : tipoAtual,
        patch.status !== undefined ? patch.status : statusAtual);
    }
    if (patch && (patch.proximaAcao !== undefined || patch.dataAcomp !== undefined)) {
      var tipoEf = patch.tipo !== undefined ? patch.tipo : String(sh.getRange(row, 5).getValue() || "");
      var statusEf = patch.status !== undefined ? patch.status : String(sh.getRange(row, 13).getValue() || "");
      if (tipoEf === "Venda - Proposta" && statusEf !== "Perdida") {
        var proxEf = validarProximaAcao_(
          patch.proximaAcao !== undefined ? patch.proximaAcao : sh.getRange(row, COL_PROX).getValue(),
          patch.dataAcomp !== undefined ? patch.dataAcomp : dataISO_(sh.getRange(row, COL_ACOMP).getValue(), ss_().getSpreadsheetTimeZone()));
        patch.proximaAcao = proxEf.proximaAcao; patch.dataAcomp = proxEf.dataAcomp;
      } else { patch.proximaAcao = ""; patch.dataAcomp = ""; }
    }
    // W (atrasoDesde) é só do servidor: cliente não escreve nela.
    if (patch && patch.status === "Perdida") {
      patch.proximaAcao = ""; patch.dataAcomp = "";
      sh.getRange(row, COL_ATRASO).setValue("");
    } else if (patch && patch.dataAcomp !== undefined) {
      var vOld = dataISO_(sh.getRange(row, COL_ACOMP).getValue(), ss_().getSpreadsheetTimeZone());
      var wOld = dataISO_(sh.getRange(row, COL_ATRASO).getValue(), ss_().getSpreadsheetTimeZone());
      var hojeS = Utilities.formatDate(new Date(), ss_().getSpreadsheetTimeZone(), "yyyy-MM-dd");
      if (!wOld && vOld && vOld < hojeS) sh.getRange(row, COL_ATRASO).setValue(vOld);
    }
    if (patch) delete patch.atrasoDesde;
    if (patch && patch.convertidaDeProposta) {
      var tipoEfetivo = patch.tipo !== undefined ? patch.tipo : String(sh.getRange(row, 5).getValue() || "");
      validarVinculoProposta_(sh, gerenteId, tipoEfetivo, patch.convertidaDeProposta, row);
    }
    Object.keys(patch || {}).forEach(function (k) {
      var col = CAMPOS_EDITAVEIS[k];
      if (!col) return;
      var v = patch[k];
      if (k === "data") v = dataCelula_(validarData_(v));
      else if (k === "vgv") v = (v === "" || v == null) ? "" : validarVgv_("Venda - Proposta", v);
      else if (typeof v === "string") v = textoSeguro_(v, k === "observacao" ? 1000 : 200);
      sh.getRange(row, col).setValue(v === undefined || v === null ? "" : v);
      if (k === "tipo") sh.getRange(row, 3).setValue(pilarDoTipo_(v));
    });
    sh.getRange(row, 16).setValue(new Date().toISOString() + " · " + u.nome);
    return { ok: true };
  } finally { lock.releaseLock(); }
}
function deleteEntry_(gerenteId, criadoEm) {
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var sh = abaRegistro_();
    var row = acharLinhaRegistro_(sh, gerenteId, criadoEm);
    if (row === -1) falha_("dados", "registro não encontrado");
    sh.deleteRow(row);
    return { ok: true };
  } finally { lock.releaseLock(); }
}

function isDateValue_(v) {
  return !!v && Object.prototype.toString.call(v) === "[object Date]" && !isNaN(v.getTime());
}
// gerenteId vazio (só o Diretor chega aqui assim) = todos os gerentes de uma vez
function listEntries_(gerenteId, comGP) {
  var sh = abaRegistro_();
  var last = sh.getLastRow();
  if (last < 2) return [];
  var rows = sh.getRange(2, 1, last - 1, COL_ORIGEM).getValues();
  var tz = ss_().getSpreadsheetTimeZone();
  var out = [];
  rows.forEach(function (r) {
    if (!r[9]) return;
    if (gerenteId && String(r[9]) !== String(gerenteId)) return;
    var d = r[0];
    var e = {
      gerenteId: String(r[9]),
      data: dataISO_(d, tz),
      tipo: String(r[4] || ""), estoque: String(r[3] || ""), primeiraOuRecorrente: String(r[6] || ""),
      parceiro: String(r[5] || ""), observacao: String(r[7] || ""), criadoEm: String(r[10] || "")
    };
    if (r[8] !== "" && r[8] !== null && r[8] !== undefined) { var nv = numeroCelula_(r[8]); if (!isNaN(nv)) e.vgv = nv; }
    if (r[11]) e.convertidaDeProposta = String(r[11]);
    if (r[12]) e.status = String(r[12]);
    if (r[13]) e.motivo = String(r[13]);
    if (r[14]) e.unidade = String(r[14]);
    if (r[19]) e.atualizacoes = lerAtualizacoes_(r[19]);
    if (r[20]) e.proximaAcao = String(r[20]);
    if (r[21]) e.dataAcomp = dataISO_(r[21], tz);
    var atrasoW = r[22] ? dataISO_(r[22], tz) : "";
    var hojeISO = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd");
    if (atrasoW) e.atrasoDesde = atrasoW;
    else if (e.dataAcomp && e.dataAcomp < hojeISO) e.atrasoDesde = e.dataAcomp;
    if (r[23]) e.atividadeOrigem = String(r[23]);
    if (comGP && r[16]) { e.gpValidacao = String(r[16]); e.gpObs = String(r[17] || ""); e.gpQuem = String(r[18] || ""); }
    out.push(e);
  });
  return out;
}

/* =================== Tratativas da proposta =================== */

function lerAtualizacoes_(txt) {
  return String(txt || "").split("\n").map(function (l) {
    var p = l.split(" · ");
    if (p.length < 3) return null;
    return { em: p[0], por: p[1], texto: p.slice(2).join(" · ") };
  }).filter(function (x) { return x && x.texto; });
}
// acrescenta uma linha no histórico — nunca apaga as anteriores
function atualizarProposta_(gerenteId, criadoEm, texto, u, proximaAcao, dataAcomp) {
  texto = String(texto || "").replace(/\s+/g, " ").trim().slice(0, 500);
  if (texto && texto.length < 3) falha_("dados", "escreva a atualização");
  var prox = null; // validado dentro do lock, conforme o status da proposta
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var sh = abaRegistro_();
    var row = acharLinhaRegistro_(sh, gerenteId, criadoEm);
    if (row === -1) falha_("dados", "registro não encontrado");
    if (String(sh.getRange(row, 5).getValue()) !== "Venda - Proposta") falha_("dados", "só proposta tem atualização");
    if (String(sh.getRange(row, 13).getValue() || "") !== "Perdida") prox = validarProximaAcao_(proximaAcao, dataAcomp);
    var tz = ss_().getSpreadsheetTimeZone();
    // texto de atualização grava na coluna T (zera os 7 dias); mudar só
    // próxima ação/data NÃO grava na T e não conta como atualização.
    if (texto) {
      var linha = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd HH:mm") + " · " + textoSeguro_(u.nome, 120) + " · " + texto;
      var cel = sh.getRange(row, COL_ATUALIZ), atual = String(cel.getValue() || "");
      cel.setValue(atual ? atual + "\n" + linha : linha);
    }
    if (prox) {
      var vAntiga = dataISO_(sh.getRange(row, COL_ACOMP).getValue(), tz);
      var wAtual = dataISO_(sh.getRange(row, COL_ATRASO).getValue(), tz);
      sh.getRange(row, COL_PROX, 1, 2).setValues([[textoSeguro_(prox.proximaAcao, 120), prox.dataAcomp]]);
      if (texto) sh.getRange(row, COL_ATRASO).setValue("");
      else if (!wAtual && vAntiga && vAntiga < Utilities.formatDate(new Date(), tz, "yyyy-MM-dd"))
        sh.getRange(row, COL_ATRASO).setValue(vAntiga);
    }
    sh.getRange(row, 16).setValue(new Date().toISOString() + " · " + u.nome);
    return { ok: true };
  } finally { lock.releaseLock(); }
}

/* =================== Gerente de Produto (GP) =================== */

// Decisão do Rogerio (18/12/2026, M-01): GP confirma o que acontece no
// stand; treinamento na imobiliária não precisa de validação. Mesma lista
// do TIPOS_GP_VALIDAVEIS no app.js — mudar nos dois lados juntos.
var TIPOS_GP_VALIDAVEIS = {
  "Visitas - Visita": 1, "Visitas - Retorno": 1,
    "Treinamento - Em Stand": 1, "Treinamento - Plantão no stand": 1,
    "Treinamento - Apresentação de produto no stand": 1
};
function gpVe_(tipo) { return !!TIPOS_GP_VALIDAVEIS[tipo]; }
// tudo dos produtos do GP (pro resumo dele) — sem observação do gerente, sem valores,
// sem motivo de perda e sem tratativas. Só visita e treino no stand são validáveis.
function listEntriesGP_(u) {
  if (u.papel !== "gp") falha_("proibido", "só Gerente de Produto");
  var meus = {};
  (acharLogin_(u.id).produtos || []).forEach(function (p) { meus[normalizeNome_(p)] = true; });
  var sh = abaRegistro_();
  var last = sh.getLastRow();
  if (last < 2) return [];
  var rows = sh.getRange(2, 1, last - 1, COLS_GP).getValues();
  var tz = ss_().getSpreadsheetTimeZone();
  var out = [];
  rows.forEach(function (r) {
    if (!r[9] || !meus[normalizeNome_(r[3])] || !r[4]) return;
    var d = r[0];
    out.push({
      gerenteId: String(r[9]), gerenteNome: String(r[1] || ""),
      data: dataISO_(d, tz),
      tipo: String(r[4] || ""), estoque: String(r[3] || ""), parceiro: String(r[5] || ""),
      unidade: String(r[14] || ""), status: String(r[12] || ""), criadoEm: String(r[10] || ""),
      validavel: gpVe_(String(r[4])),
      gpValidacao: String(r[16] || ""), gpObs: String(r[17] || "")
    });
  });
  return out;
}
function validarGP_(u, gerenteId, criadoEm, valor, obs) {
  if (u.papel !== "gp") falha_("proibido", "só Gerente de Produto");
  valor = String(valor || "");
  if (valor && !VALIDACOES_GP[valor]) falha_("dados", "opção inválida");
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var sh = abaRegistro_();
    var row = acharLinhaRegistro_(sh, gerenteId, criadoEm);
    if (row === -1) falha_("dados", "registro não encontrado");
    var linha = sh.getRange(row, 1, 1, 5).getValues()[0];
    var meus = (acharLogin_(u.id).produtos || []).map(normalizeNome_);
    if (meus.indexOf(normalizeNome_(linha[3])) === -1 || !gpVe_(String(linha[4]))) falha_("proibido", "fora dos produtos do GP");
    sh.getRange(row, 17, 1, 3).setValues([[valor, textoSeguro_(obs, 1000), valor || obs ? u.nome + " · " + new Date().toISOString() : ""]]);
    return { ok: true };
  } finally { lock.releaseLock(); }
}

/* =================== Corretores (Portal) =================== */

function normalizeNome_(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
}
function corretorMatchesGerente_(texto, nomeGerente) {
  var a = normalizeNome_(texto), b = normalizeNome_(nomeGerente);
  if (!a || !b) return false;
  return a === b || a.indexOf(b + " ") === 0;
}
function formatDataHora_(cell, tz) {
  return isDateValue_(cell) ? Utilities.formatDate(cell, tz, "dd/MM/yyyy HH:mm") : String(cell || "");
}
// CPF, CNPJ e senha do corretor NUNCA saem da planilha de cadastros.
function listCorretores_(gerenteId) {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID_CADASTROS);
  var sh = ss.getSheetByName(SHEET_CADASTROS);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var ncol = Math.min(sh.getMaxColumns(), 16);
  var rows = sh.getRange(2, 1, last - 1, ncol).getValues();
  var tz = ss.getSpreadsheetTimeZone();
  var gerentes = listLogins_().filter(function (l) { return l.papel === "gerente"; });
  var want = (gerenteId && gerenteId !== "all") ? String(gerenteId) : null;
  var out = [];
  rows.forEach(function (r) {
    if (!r[1]) return;
    var texto = String(r[10] || ""), match = null;
    for (var i = 0; i < gerentes.length; i++) if (corretorMatchesGerente_(texto, gerentes[i].nome)) { match = gerentes[i]; break; }
    if (want && (!match || match.id !== want)) return;
    out.push({
      dataCadastro: formatDataHora_(r[0], tz), nome: String(r[1] || ""), creci: String(r[3] || ""),
      atuaComo: String(r[5] || ""), imobiliaria: String(r[6] || ""), whatsapp: String(r[8] || ""), email: String(r[9] || ""),
      gerenteEscolhidoTexto: texto, gerenteId: match ? match.id : null, gerenteNome: match ? match.nome : null,
      ultimoAcesso: formatDataHora_(r[12], tz),
      numAcessos: (r[13] === "" || r[13] == null) ? null : Number(r[13]),
      origem: textoSeguro_(r[15], 120) // coluna P: por qual link o corretor chegou ao Portal
    });
  });
  out.reverse();
  return out;
}

/* =================== Metas =================== */

var METAS_LABELS = {
  plantao: "Plantão no stand",
  visita: "Visita a imobiliária",
  apresentacao: "Apresentação de produto",
  vgvMensal: "VGV do mês por gerente (R$)"
};
// Rótulos antigos na aba Metas (antes da correção de nomes de 18/12):
// getMetas_ aceita como alternativa e setMetas_ reescreve na mesma linha.
var METAS_LABELS_ANTIGOS = { plantao: "Plantão de estoque", apresentacao: "Apresentação de lançamento" };
var METAS_PILAR = { plantao: "Treinamento", visita: "Treinamento", apresentacao: "Treinamento", vgvMensal: "Venda" };
var METAS_PERIODO = { plantao: "Semana", visita: "Semana", apresentacao: "Semana", vgvMensal: "Mês" };

function getMetas_() {
  var sh = ss_().getSheetByName(SHEET_METAS);
  var last = sh.getLastRow();
  var rows = last < 2 ? [] : sh.getRange(2, 1, last - 1, 3).getValues();
  var por = {};
  rows.forEach(function (r) { por[String(r[1])] = r[2]; });
  var out = {};
  Object.keys(METAS_LABELS).forEach(function (k) {
    var v = por[METAS_LABELS[k]];
    if (v === undefined && METAS_LABELS_ANTIGOS[k]) v = por[METAS_LABELS_ANTIGOS[k]];
    out[k] = Number(v) || 0;
  });
  return out;
}
function setMetas_(metas) {
  var sh = ss_().getSheetByName(SHEET_METAS);
  Object.keys(METAS_LABELS).forEach(function (k) {
    if (metas[k] === undefined) return;
    var label = METAS_LABELS[k], last = sh.getLastRow();
    var col = last < 2 ? [] : sh.getRange(2, 2, last - 1, 1).getValues();
    for (var i = 0; i < col.length; i++) {
      if (String(col[i][0]) === label) { sh.getRange(2 + i, 3).setValue(Number(metas[k]) || 0); return; }
      if (METAS_LABELS_ANTIGOS[k] && String(col[i][0]) === METAS_LABELS_ANTIGOS[k]) {
        sh.getRange(2 + i, 2).setValue(label); // migra o rótulo na mesma linha
        sh.getRange(2 + i, 3).setValue(Number(metas[k]) || 0);
        return;
      }
    }
    sh.appendRow([METAS_PILAR[k], label, Number(metas[k]) || 0, METAS_PERIODO[k], ""]);
  });
  return { ok: true };
}

/* =================== teste manual =================== */
// Rode pelo editor para conferir: lista os logins (sem senha) e as metas.
function testar() {
  console.log(JSON.stringify(listLogins_()));
  console.log(JSON.stringify(getMetas_()));
}

// Agregado do time p/ equivalência "falta = N vendas": só média e contagem,
// nenhuma linha de outro gerente vai pro cliente do gerente.
function ticketMedio_() {
  var sh = abaRegistro_(), last = sh.getLastRow();
  if (last < 2) return { ticketTime: 0, nTime: 0 };
  var tz = ss_().getSpreadsheetTimeZone();
  var corte = Utilities.formatDate(new Date(Date.now() - 180 * 86400000), tz, "yyyy-MM-dd");
  var rows = sh.getRange(2, 1, last - 1, 13).getValues();
  var soma = 0, n = 0;
  rows.forEach(function (r) {
    if (String(r[4] || "") !== "Venda - Venda") return;
    var st = String(r[12] || "");
    if (st === "Cancelado" || st === "Agendado") return;
    var d = dataISO_(r[0], tz);
    if (!d || d < corte) return;
    var v = numeroCelula_(r[8]);
    if (v > 0) { soma += v; n++; }
  });
  return { ticketTime: n ? soma / n : 0, nTime: n };
}
