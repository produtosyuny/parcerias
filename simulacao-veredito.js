var TIPOS_PILAR=function(t){return t?t.split(' - ')[0]:''};
function fmtBRLCurto_(v){return 'R$ '+(v/1000000).toFixed(2).replace('.',',')+' mi';}
function unidadeDe_(e){return e.unidade||'';}
function statusEfetivo_(e){
    if (e.tipo === "Venda - Venda") return "Realizado";
    if (e.tipo === "Venda - Proposta") return e.status === "Perdida" ? "Perdida" : "Em negociação";
    if (e.status === "Agendado" || e.status === "Realizado" || e.status === "Cancelado") return e.status;
    return (e.data && e.data > "2026-12-19") ? "Agendado" : "Realizado";
  }
function contaComoFeito_(e){
    var st = statusEfetivo_(e);
    if (st === "Agendado" || st === "Cancelado") return false;
    // Decisao Rogerio 18/12: nao aconteceu / GP sozinho PERMANECE contando.
    // Trabalho do gerente nao e so atender; rastreavel nos alertas, auditoria dele depois.
    return true;
  }
  // Entrega 6 (simulação): veredito por gerente. Função pura, sem tela ainda.
function vereditoGerente_(entries, hoje, janela){
    var JAN = janela || 4;
    function isoMais(iso, dias){
      var d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + dias);
      return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    }
    var fimAtual = hoje, iniAtual = isoMais(hoje, -(JAN * 7 - 1));
    var fimAnt = isoMais(iniAtual, -1), iniAnt = isoMais(fimAnt, -(JAN * 7 - 1));
    function medir(ini, fim){
      var m = { atividade: 0, carteiraSet: {}, oportunidades: 0, resultado: 0, temRegistro: false, registros: 0, propSet: {} };
      (entries || []).forEach(function(e){
        if (!e.data || e.data < ini || e.data > fim) return;
        m.temRegistro = true; m.registros++;
        if ((TIPOS_PILAR(e.tipo) === "Visitas" || TIPOS_PILAR(e.tipo) === "Treinamento") && contaComoFeito_(e)) m.atividade++;
        if (ehContatoEfetivo_(e) && e.parceiro) m.carteiraSet[String(e.parceiro).trim().toLowerCase()] = 1;
        if (e.tipo === "Venda - Proposta"){
          var chave = [String(e.parceiro || "").trim().toLowerCase(), unidadeDe_(e), String(e.estoque || "").trim().toLowerCase()].join("|");
          if (!m.propSet[chave]){ m.propSet[chave] = 1; m.oportunidades++; }
        }
        if (e.tipo === "Venda - Venda" && contaComoFeito_(e) && typeof e.vgv === "number") m.resultado += e.vgv;
      });
      m.carteira = Object.keys(m.carteiraSet).length;
      return m;
    }
    var a = medir(iniAnt, fimAnt), b = medir(iniAtual, fimAtual);
    var dims = [
      { nome: "Atividade", ant: a.atividade, atual: b.atividade, piso: 2 },
      { nome: "Carteira", ant: a.carteira, atual: b.carteira, piso: 2 },
      { nome: "Propostas", ant: a.oportunidades, atual: b.oportunidades, piso: 2 },
      { nome: "VGV", ant: a.resultado, atual: b.resultado, piso: 300000 }
    ];
    dims.forEach(function(d){
      if (!a.temRegistro && !b.temRegistro){ d.estado = "sem dados"; return; }
      var dif = d.atual - d.ant;
      var pctOk = d.ant === 0 ? true : Math.abs(dif) >= Math.abs(d.ant) * 0.2;
      if (dif >= d.piso && pctOk) d.estado = "Sobe";
      else if (dif <= -d.piso && pctOk) d.estado = "Cai";
      else d.estado = "Igual";
    });
    var comDados = dims.filter(function(d){ return d.estado !== "sem dados"; });
    var primeiro = (entries || []).reduce(function(min, e){ return e.data && (!min || e.data < min) ? e.data : min; }, "");
    var baseCurta = a.registros < 5 || (primeiro && primeiro > iniAnt);
    var sobem = dims.filter(function(d){ return d.estado === "Sobe"; });
    var caem = dims.filter(function(d){ return d.estado === "Cai"; });
    var chaveSobe = sobem.some(function(d){ return d.nome === "Propostas" || d.nome === "VGV"; });
    var chaveCai = caem.some(function(d){ return d.nome === "Propostas" || d.nome === "VGV"; });
    var veredito;
    if (baseCurta || comDados.length < 2) veredito = "Dados insuficientes";
    else if (sobem.length >= 2 && caem.length === 0 && chaveSobe) veredito = "Melhorando";
    else if (caem.length >= 2 && sobem.length === 0 && chaveCai) veredito = "Caindo";
    else veredito = "Estável";
    function fmt(d){
      if (d.estado === "sem dados") return d.nome + " sem dados";
      if (d.estado === "Igual") return d.nome + " igual";
      var f = d.nome === "VGV" ? function(v){ return fmtBRLCurto_(v); } : function(v){ return String(v); };
      return d.nome + " " + f(d.ant) + " → " + f(d.atual);
    }
    return {
      veredito: veredito, janela: JAN,
      periodo: iniAnt + " a " + fimAnt + " × " + iniAtual + " a " + fimAtual,
      dimensoes: dims, explicacao: dims.map(fmt).join(" · ")
    };
  }
function ehContatoEfetivo_(e){
    if (e.tipo === "Parceiros - Tentativa") return false;
    return contaComoFeito_(e) || e.tipo === "Venda - Proposta" || e.tipo === "Parceiros - Contato";
  }

function perfil(nome, ant, atual){
  const entries=[];
  function add(data,tipo,n,parc,vgv){for(let i=0;i<n;i++)entries.push({data,tipo,parceiro:parc&&parc.length?parc[i%parc.length]:"P"+i,vgv:vgv||0,status:"Realizado",unidade:"U"+i,estoque:"155"});}
  if(ant.atividade) add("2026-10-20","Visitas - Visita",1,ant.parceiros);
  add("2026-11-10","Visitas - Visita",ant.atividade,ant.parceiros);
  add("2026-11-10","Venda - Proposta",ant.propostas,ant.parceiros);
  if(ant.vgv)add("2026-11-10","Venda - Venda",1,ant.parceiros,ant.vgv);
  add("2026-12-10","Visitas - Visita",atual.atividade,atual.parceiros);
  add("2026-12-10","Venda - Proposta",atual.propostas,atual.parceiros);
  if(atual.vgv)add("2026-12-10","Venda - Venda",1,atual.parceiros,atual.vgv);
  return {nome,entries};
}
const perfis=[
 perfil("Melhorando",{atividade:8,propostas:3,vgv:600000,parceiros:["A","B","C","D"]},{atividade:12,propostas:6,vgv:650000,parceiros:["A","B","C","D","E","F"]}),
 perfil("Estável",{atividade:10,propostas:4,vgv:800000,parceiros:["A","B","C","D","E"]},{atividade:11,propostas:4,vgv:820000,parceiros:["A","B","C","D","E"]}),
 perfil("Caindo",{atividade:14,propostas:6,vgv:1200000,parceiros:["A","B","C","D","E","F","G"]},{atividade:8,propostas:2,vgv:500000,parceiros:["A","B","C"]}),
 perfil("Novo",{atividade:0,propostas:0,vgv:0,parceiros:[]},{atividade:3,propostas:2,vgv:0,parceiros:["A","B","C"]})
];
perfis.forEach(p=>{const r=vereditoGerente_(p.entries,"2026-12-19",4);console.log(p.nome,"=>",r.veredito,"|",r.explicacao);});
