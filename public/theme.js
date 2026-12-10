// theme.js: picks the look for today and puts it on the <html> tag.
// Monday paper, Tuesday night, Wednesday studio, Thursday desert,
// Friday electric, Saturday mono, Sunday blueprint.
// A chosen look stays for today only, so tomorrow starts fresh.
// Try one now with ?theme=night (or paper, studio, desert, electric, mono, blueprint).
(() => {
  const looks = ["paper", "night", "studio", "desert", "electric", "mono", "blueprint"];
  const today = new Date();
  const stamp = `${today.getFullYear()}-${today.getMonth() + 1}-${today.getDate()}`;
  const dayLook = looks[(today.getDay() + 6) % 7];

  let pick = "";
  try {
    const wanted = new URLSearchParams(location.search).get("theme");
    if (wanted && looks.includes(wanted)) {
      pick = wanted;
      sessionStorage.setItem("jg-look", `${stamp}:${wanted}`);
    } else {
      const saved = sessionStorage.getItem("jg-look") || "";
      if (saved.startsWith(`${stamp}:`)) pick = saved.slice(stamp.length + 1);
    }
  } catch {
    pick = "";
  }

  const look = looks.includes(pick) ? pick : dayLook;
  document.documentElement.dataset.theme = look;
  document.documentElement.dataset.lookName = look;
})();
