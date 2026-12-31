(() => {
  const choices = [...document.querySelectorAll('.theme-picker [data-choice]')];
  const themeColor = document.querySelector('meta[name="theme-color"]');
  const colors = { valley: '#eef3e9', night: '#081610', field: '#f7f1e5', aerial: '#edf3f0', wild: '#141e13' };

  function applyTheme() {
    const requested = location.hash.slice(1);
    const theme = choices.some((button) => button.dataset.choice === requested) ? requested : 'wild';
    document.documentElement.dataset.theme = theme;
    themeColor.content = colors[theme];
    for (const button of choices) {
      button.setAttribute('aria-pressed', String(button.dataset.choice === theme));
    }
  }

  for (const button of choices) {
    button.addEventListener('click', () => {
      history.replaceState(null, '', '#' + button.dataset.choice);
      applyTheme();
    });
  }
  window.addEventListener('hashchange', applyTheme);
  document.getElementById('show-crew').addEventListener('click', () => {
    const crew = document.getElementById('crew-panel');
    crew.focus({ preventScroll: true });
    crew.scrollIntoView({ block: 'start' });
  });
  applyTheme();
})();
