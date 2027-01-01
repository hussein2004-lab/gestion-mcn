// Noms et désignations toujours en majuscules : les champs de classe « maj » sont convertis pendant la frappe.
// L'affichage est déjà en majuscules (CSS) et le serveur convertit aussi : ici, c'est la valeur du champ qui suit.
function upper(el) {
  const up = el.value.toLocaleUpperCase('fr');
  if (up === el.value) return;
  const { selectionStart: a, selectionEnd: b } = el;
  el.value = up;
  if (document.activeElement === el) el.setSelectionRange(a, b); // le curseur reste à sa place
}
const on = (e) => { if (e.target.classList?.contains('maj')) upper(e.target); };
// Pendant une composition (accent, clavier de téléphone), on attend la fin : changer la valeur la casserait
document.addEventListener('input', (e) => { if (!e.isComposing) on(e); }, true);
document.addEventListener('compositionend', on, true);
document.addEventListener('change', on, true);
