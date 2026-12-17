(function () {
  "use strict";
  var api = window.xuperDesktopInfo || null;
  var presets = [
    { width: 1280, height: 720 },
    { width: 1366, height: 768 },
    { width: 1600, height: 900 },
    { width: 1920, height: 1080 }
  ];

  function make(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function mount() {
    var panel = document.getElementById("pc-display-panel");
    if (!panel || panel.getAttribute("data-pc-window-ready") === "1") return;
    panel.setAttribute("data-pc-window-ready", "1");

    var root = make("section", "pc-window-settings");
    root.setAttribute("aria-label", "Tamaño de ventana de Xuper TV");
    root.appendChild(make("div", "pc-window-title", "Resolución de ventana (PC)"));
    root.appendChild(make("div", "pc-window-help", "Elegí el tamaño de la ventana. Esto no cambia la resolución de Windows ni la del monitor."));

    var presetRow = make("div", "pc-window-presets");
    var status = make("div", "pc-window-status", "Consultando el tamaño disponible del monitor…");
    var widthInput = make("input", "pc-window-input");
    var heightInput = make("input", "pc-window-input");

    function setStatus(message, isError) {
      status.textContent = String(message || "");
      status.classList.toggle("is-error", !!isError);
      status.classList.toggle("is-success", !isError);
    }

    async function refreshInfo() {
      if (!api || !api.getWindowInfo) {
        setStatus("El control de resolución no está disponible en esta compilación.", true);
        return;
      }
      try {
        var info = await api.getWindowInfo();
        presetRow.querySelectorAll("button[data-width]").forEach(function (button) {
          var w = Number(button.getAttribute("data-width"));
          var h = Number(button.getAttribute("data-height"));
          button.disabled = w > info.maxWidth || h > info.maxHeight;
          button.title = button.disabled
            ? "Este tamaño supera el espacio disponible en el monitor actual."
            : "Cambiar la ventana a " + w + " × " + h + " píxeles.";
        });
        widthInput.max = String(info.maxWidth);
        heightInput.max = String(info.maxHeight);
        if (info.maximized) {
          widthInput.value = "";
          heightInput.value = "";
        } else {
          if (!widthInput.value) widthInput.value = String(info.width);
          if (!heightInput.value) heightInput.value = String(info.height);
        }
        setStatus("Ventana actual: " + info.width + " × " + info.height + " · Área disponible: " + info.workAreaWidth + " × " + info.workAreaHeight + ".", false);
      } catch (error) {
        setStatus((error && error.message) || "No se pudo consultar la pantalla.", true);
      }
    }

    async function applySize(width, height) {
      if (!api || !api.setWindowSize) {
        setStatus("El cambio de resolución no está disponible.", true);
        return;
      }
      setStatus("Aplicando " + width + " × " + height + "…", false);
      try {
        var result = await api.setWindowSize({ width: width, height: height });
        if (!result || !result.ok) {
          setStatus((result && result.message) || "No se pudo aplicar ese tamaño.", true);
          return;
        }
        setStatus("Resolución de ventana aplicada: " + result.width + " × " + result.height + ".", false);
        await refreshInfo();
      } catch (error) {
        setStatus((error && error.message) || "No se pudo cambiar el tamaño de la ventana.", true);
      }
    }

    presets.forEach(function (preset) {
      var button = make("button", "pc-window-button", preset.width + " × " + preset.height);
      button.type = "button";
      button.setAttribute("data-width", String(preset.width));
      button.setAttribute("data-height", String(preset.height));
      button.addEventListener("click", function () { applySize(preset.width, preset.height); });
      presetRow.appendChild(button);
    });

    var maximizeButton = make("button", "pc-window-button pc-window-maximize", "Maximizar");
    maximizeButton.type = "button";
    maximizeButton.addEventListener("click", async function () {
      if (!api || !api.maximizeWindow) return;
      try {
        await api.maximizeWindow();
        setStatus("Xuper TV ocupa ahora el área disponible del monitor.", false);
        await refreshInfo();
      } catch (error) {
        setStatus((error && error.message) || "No se pudo maximizar la ventana.", true);
      }
    });
    presetRow.appendChild(maximizeButton);

    var customTitle = make("div", "pc-window-custom-title", "Resolución personalizada");
    var customRow = make("div", "pc-window-custom");
    widthInput.type = "number";
    widthInput.min = "960";
    widthInput.max = "7680";
    widthInput.step = "1";
    widthInput.placeholder = "Ancho";
    widthInput.setAttribute("aria-label", "Ancho en píxeles");
    heightInput.type = "number";
    heightInput.min = "540";
    heightInput.max = "4320";
    heightInput.step = "1";
    heightInput.placeholder = "Alto";
    heightInput.setAttribute("aria-label", "Alto en píxeles");
    var separator = make("span", "pc-window-times", "×");
    var applyButton = make("button", "pc-window-button pc-window-apply", "Aplicar resolución");
    applyButton.type = "button";

    function applyCustom() {
      var width = Math.round(Number(widthInput.value));
      var height = Math.round(Number(heightInput.value));
      if (!Number.isFinite(width) || !Number.isFinite(height) || width < 960 || height < 540) {
        setStatus("El mínimo es 960 × 540 píxeles. Introducí un ancho y un alto válidos.", true);
        return;
      }
      applySize(width, height);
    }
    applyButton.addEventListener("click", applyCustom);
    [widthInput, heightInput].forEach(function (input) {
      input.addEventListener("keydown", function (event) {
        if (event.key === "Enter") applyCustom();
      });
    });
    customRow.appendChild(widthInput);
    customRow.appendChild(separator);
    customRow.appendChild(heightInput);
    customRow.appendChild(applyButton);

    root.appendChild(presetRow);
    root.appendChild(customTitle);
    root.appendChild(customRow);
    root.appendChild(status);
    panel.appendChild(root);
    refreshInfo();
  }

  function startObserver() {
    mount();
    if (typeof MutationObserver !== "undefined") {
      var observer = new MutationObserver(mount);
      observer.observe(document.body, { childList: true, subtree: true });
    } else {
      var attempts = 0;
      var timer = setInterval(function () {
        mount();
        attempts++;
        if (document.getElementById("pc-display-panel") || attempts > 40) clearInterval(timer);
      }, 250);
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startObserver, { once: true });
  else startObserver();
})();
