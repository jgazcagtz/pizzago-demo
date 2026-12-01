import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

/* Seguridad (item de remediación 3, solo tests): las listas de roles god y
   staff viven duplicadas en lib/auth.js, firestore.rules y admin.js. Este
   test compara los conjuntos por separado para que cualquier drift rompa CI.
   No refactoriza listas, roles ni reglas; si hay drift real, el fallo pide
   decisión sobre la autoridad correcta. */

const root = fileURLToPath(new URL('..', import.meta.url));
const read = file => fs.readFileSync(root + file, 'utf8');
const authSource = read('lib/auth.js');
const adminSource = read('admin.js');
const rulesSource = read('firestore.rules');

const emailsOf = text => [...text.matchAll(/['"]([^'"\s@]+@[^'"\s]+)['"]/g)].map(m => m[1].toLowerCase());
const sorted = list => [...new Set(list)].sort();

/* Cada parser debe reconocer explícitamente su declaración: si el formato
   cambia o la declaración desaparece, el test falla en lugar de comparar
   tres extracciones vacías por accidente. */
function arrayDecl(source, name, file) {
  const match = source.match(new RegExp('(?:export\\s+)?const\\s+' + name + '\\s*=\\s*(\\[[^\\]]*\\])'));
  assert.ok(match, file + ' debe declarar ' + name + ' como array literal');
  const emails = emailsOf(match[1]);
  assert.ok(emails.length > 0, file + ' declara ' + name + ' sin correos; verificar parser o contrato');
  return emails;
}
function rulesFunctionEmails(source, fn, file) {
  const start = source.indexOf('function ' + fn + '(');
  assert.ok(start !== -1, file + ' debe declarar la función ' + fn);
  const end = source.indexOf('}', start);
  assert.ok(end > start, file + ': no se pudo cerrar el cuerpo de ' + fn);
  const emails = emailsOf(source.slice(start, end));
  assert.ok(emails.length > 0, file + ': ' + fn + ' sin correos reconocibles; verificar parser');
  return emails;
}

test('god email sets are identical across lib/auth.js, firestore.rules and admin.js', () => {
  const fromAuth = sorted(arrayDecl(authSource, 'GOD_EMAILS', 'lib/auth.js'));
  const fromAdmin = sorted(arrayDecl(adminSource, 'GOD_EMAILS', 'admin.js'));
  const fromRules = sorted(rulesFunctionEmails(rulesSource, 'isGod', 'firestore.rules'));
  assert.deepEqual(fromAuth, fromRules, 'lib/auth.js y firestore.rules difieren en god');
  assert.deepEqual(fromAuth, fromAdmin, 'lib/auth.js y admin.js difieren en god');
});

test('staff-only email sets match between admin.js and firestore.rules', () => {
  const god = arrayDecl(adminSource, 'GOD_EMAILS', 'admin.js');
  const staff = arrayDecl(adminSource, 'STAFF_EMAILS', 'admin.js');
  // STAFF_EMAILS incluye a los god: el conjunto comparable con las reglas es
  // el staff estricto (staff que no es god).
  const staffOnly = sorted(staff.filter(e => !god.includes(e)));
  const rulesStaff = sorted(rulesFunctionEmails(rulesSource, 'isStaff', 'firestore.rules'));
  assert.deepEqual(staffOnly, rulesStaff, 'admin.js (staff sin god) y firestore.rules difieren en staff');
  // Jerarquía declarada en admin.js: todo god es también staff.
  assert.deepEqual(sorted(god.filter(e => !staff.includes(e))), [], 'admin.js declara gods fuera de STAFF_EMAILS');
});

test('lib/auth.js declares god only; any future staff list there must match admin.js', () => {
  const hasStaffDecl = /(?:export\s+)?const\s+STAFF_EMAILS\s*=/.test(authSource);
  if (hasStaffDecl) {
    const fromAuth = sorted(arrayDecl(authSource, 'STAFF_EMAILS', 'lib/auth.js'));
    const fromAdmin = sorted(arrayDecl(adminSource, 'STAFF_EMAILS', 'admin.js'));
    assert.deepEqual(fromAuth, fromAdmin, 'nuevo STAFF_EMAILS en lib/auth.js no coincide con admin.js');
  } else {
    // Contrato actual: el servidor solo conoce god; staff es un rol del panel
    // (admin.js) y de las reglas de demo. Lista legítimemente ausente.
    assert.ok(/export const GOD_EMAILS/.test(authSource), 'lib/auth.js sigue declarando GOD_EMAILS');
  }
});
