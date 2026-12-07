// Read only the currently displayed event and its market buttons; no account data.
// Try to activate "Crear apuesta" mode first so multi-selection combinadas are possible.
export const CAPTURE_TRIUNFO_SCRIPT = `(function () {
  var post = function (msg) { window.ReactNativeWebView.postMessage(JSON.stringify(msg)); };
  try {
    if (location.hostname !== 'triunfobet.com' && !location.hostname.endsWith('.triunfobet.com')) throw new Error('Abre Triunfo Bet para capturar las cuotas.');
    function collectRoots() {
      var roots = [];
      function visit(root) {
        if (!root || roots.indexOf(root) !== -1) return;
        roots.push(root);
        Array.from(root.querySelectorAll('*')).forEach(function(element) {
          if (element.shadowRoot) visit(element.shadowRoot);
          if (element.tagName === 'IFRAME') {
            try { if (element.contentDocument) visit(element.contentDocument); } catch (_) {}
          }
        });
      }
      visit(document);
      return roots;
    }
    function all(roots, selector) { return roots.reduce(function(result, root) { return result.concat(Array.from(root.querySelectorAll(selector))); }, []); }
    function findBetBuilder(roots) {
      var pattern = /(crear\\s*apuesta|crea\\s*tu\\s*apuesta|arma\\s*tu\\s*apuesta|bet\\s*builder)/i;
      var candidates = all(roots, 'button, a, [role="button"], [class*="Tab"], [class*="BetBuilder"], [class*="CreateBet"]');
      for (var i = 0; i < candidates.length; i++) {
        var text = (candidates[i].textContent || '').trim();
        if (text && pattern.test(text) && candidates[i].offsetParent !== null) return candidates[i];
      }
      return null;
    }
    function isActive(element) {
      if (!element) return false;
      var aria = element.getAttribute('aria-selected');
      if (aria === 'true') return true;
      var cls = (element.className && element.className.baseVal) || element.className || '';
      return /(active|selected|current)/i.test(String(cls));
    }
    function capture() {
      var roots = collectRoots();
      var teams = all(roots, '[class*="ScoreboardCompetitorNameBase-"]').map(function(e) { return e.textContent.trim(); }).filter(Boolean).slice(0, 2);
      if (teams.length !== 2) teams = all(roots, '[class*="BreadcrumbsCompetitorName-"]').map(function(e) { return e.textContent.trim(); }).filter(Boolean).slice(0, 2);
      var nextId = 1;
      var markets = all(roots, '[class*="EventDetailsMarketBoxContainer-"]').map(function(box) {
        var title = box.querySelector('[class*="EventDetailsMarketName-sc-"]');
        var options = Array.from(box.querySelectorAll('button[class*="OddBoxButton-"]')).map(function(button) {
          var name = button.querySelector('[class*="OddLabel-sc-"]');
          var value = button.querySelector('[class*="OddValue-"]');
          var captureId = 'opt-' + (nextId++);
          button.setAttribute('data-capture-id', captureId);
          return { captureId: captureId, name: name ? name.textContent.trim() : '', value: value ? value.textContent.trim() : '' };
        }).filter(function(option) { return option.name && option.value; });
        return { name: title ? title.textContent.trim() : '', options: options };
      }).filter(function(market) { return market.name && market.options.length; }).slice(0, 100);
      post({
        type: 'triunfo_capture', teams: teams, markets: markets, capturedAt: new Date().toISOString(),
        betBuilderActive: betBuilderActive, betBuilderTried: betBuilderTried,
        diagnostics: { roots: roots.length, teams: teams.length, markets: markets.length }
      });
    }
    var roots = collectRoots();
    var betBuilderButton = findBetBuilder(roots);
    var betBuilderTried = Boolean(betBuilderButton);
    var betBuilderActive = betBuilderButton ? isActive(betBuilderButton) : false;
    if (betBuilderButton && !betBuilderActive) {
      try { betBuilderButton.click(); betBuilderActive = true; } catch (_) { betBuilderActive = false; }
      setTimeout(capture, 1800);
    } else {
      capture();
    }
  } catch (e) {
    post({ type: 'triunfo_error', message: e && e.message ? String(e.message) : 'No se pudieron leer las cuotas de esta pantalla.' });
  }
  true;
})(); true;`;

export type TriunfoOption = { captureId: string; name: string; value: string };
export type TriunfoMarket = { name: string; options: TriunfoOption[] };
export type TriunfoCapture = {
  teams: string[];
  markets: TriunfoMarket[];
  capturedAt: string;
  betBuilderActive: boolean;
  betBuilderTried: boolean;
};

export type TriunfoSelection = { captureId: string; marketName: string; optionName: string };

export function buildMarkScript(selections: TriunfoSelection[]): string {
  const payload = JSON.stringify(selections);
  return `(function () {
    var post = function (msg) { window.ReactNativeWebView.postMessage(JSON.stringify(msg)); };
    try {
      if (location.hostname !== 'triunfobet.com' && !location.hostname.endsWith('.triunfobet.com')) throw new Error('Abre Triunfo Bet para marcar el cupón.');
      var selections = ${payload};
      var roots = [];
      function visit(root) {
        if (!root || roots.indexOf(root) !== -1) return;
        roots.push(root);
        Array.from(root.querySelectorAll('*')).forEach(function(element) {
          if (element.shadowRoot) visit(element.shadowRoot);
          if (element.tagName === 'IFRAME') { try { if (element.contentDocument) visit(element.contentDocument); } catch (_) {} }
        });
      }
      visit(document);
      function all(selector) { return roots.reduce(function(result, root) { return result.concat(Array.from(root.querySelectorAll(selector))); }, []); }
      var marked = []; var missing = [];
      selections.forEach(function (selection) {
        var button = null;
        if (selection.captureId) {
          var candidates = all('[data-capture-id="' + selection.captureId + '"]');
          if (candidates.length) button = candidates[0];
        }
        if (!button) {
          var boxes = all('[class*="EventDetailsMarketBoxContainer-"]');
          for (var i = 0; i < boxes.length && !button; i++) {
            var title = boxes[i].querySelector('[class*="EventDetailsMarketName-sc-"]');
            if (!title || title.textContent.trim() !== selection.marketName) continue;
            var buttons = Array.from(boxes[i].querySelectorAll('button[class*="OddBoxButton-"]'));
            for (var j = 0; j < buttons.length && !button; j++) {
              var label = buttons[j].querySelector('[class*="OddLabel-sc-"]');
              if (label && label.textContent.trim() === selection.optionName) button = buttons[j];
            }
          }
        }
        if (button) {
          try { button.scrollIntoView({ block: 'center' }); } catch (_) {}
          try { button.click(); marked.push(selection.captureId); }
          catch (_) { missing.push(selection.marketName + ' / ' + selection.optionName); }
        } else {
          missing.push(selection.marketName + ' / ' + selection.optionName);
        }
      });
      post({ type: 'triunfo_mark', marked: marked, missing: missing, total: selections.length });
    } catch (e) {
      post({ type: 'triunfo_mark_error', message: e && e.message ? String(e.message) : 'No se pudo marcar el cupón.' });
    }
    true;
  })(); true;`;
}
