/* instalar.js — transforma o Painel em app instalável (PWA).
 * Android/Chrome: botão "Instalar app" chama o instalador do sistema.
 * iPhone/Safari: mostra o passo a passo (Compartilhar → Adicionar à Tela de Início).
 * Já instalado (abrindo pelo ícone): não mostra nada. */
(function () {
  "use strict";
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () { navigator.serviceWorker.register("sw.js").catch(function () {}); });
  }
  var instalado = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  var ua = navigator.userAgent || "";
  var iOS = /iPhone|iPad|iPod/i.test(ua);
  var android = /Android/i.test(ua);
  var pedido = null;

  function $(id) { return document.getElementById(id); }
  function mostrar() {
    var card = $("instalar-card");
    if (!card || instalado || (!iOS && !android)) return;
    card.hidden = false;
    if (pedido) {
      $("instalar-btn").hidden = false;
      $("instalar-passos").innerHTML = "";
    } else if (iOS) {
      $("instalar-passos").innerHTML = "No iPhone, pelo <strong>Safari</strong>: toque em <strong>Compartilhar</strong> (o quadrado com a seta) → <strong>Adicionar à Tela de Início</strong> → <strong>Adicionar</strong>.";
    } else {
      $("instalar-passos").innerHTML = "No Android, pelo <strong>Chrome</strong>: toque nos <strong>três pontinhos</strong> (canto de cima) → <strong>Instalar app</strong> ou <strong>Adicionar à tela inicial</strong>.";
    }
  }
  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    pedido = e;
    mostrar();
  });
  window.addEventListener("appinstalled", function () {
    instalado = true;
    var card = $("instalar-card"); if (card) card.hidden = true;
  });
  document.addEventListener("DOMContentLoaded", function () {
    mostrar();
    var btn = $("instalar-btn");
    if (btn) btn.addEventListener("click", function () {
      if (!pedido) return;
      pedido.prompt();
      pedido.userChoice.finally(function () { pedido = null; btn.hidden = true; });
    });
  });
})();
