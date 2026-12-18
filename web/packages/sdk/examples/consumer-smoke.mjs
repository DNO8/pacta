import assert from "node:assert/strict";
import {
  armarRespaldo, calcularCompromiso, crearDocumento, firmarDocumento,
  generarSal, leerRespaldo, nuevaClaveContrato, verificarRespaldoIndependiente,
} from "@pacta/sdk";

// Fictional parties, ephemeral signing keys, and a synthetic resolver.
const params = {
  acreedor: { nombre: "Persona A", verificacion: "ver_ejemploa" },
  deudor: { nombre: "Persona B", verificacion: "ver_ejemplob" },
  monto: 1000, moneda: "CLP", fechaEntrega: "2026-09-25",
  fechaPago: "2026-10-25", ciudad: "Santiago",
};
const esperado = { red: "testnet", tx: "a".repeat(64) };
let doc = crearDocumento({ parametros: params });
for (const rol of ["acreedor", "deudor"]) {
  doc = await firmarDocumento(doc, rol, nuevaClaveContrato(), { tipo: "simulada", motivo: "fixture" });
}
const sal = generarSal();
const respaldo = leerRespaldo(JSON.stringify(armarRespaldo(doc, sal, esperado.tx)));
const anclaje = {
  tx: esperado.tx, ledger: 1, fecha: "2026-09-25T12:00:00Z", cuenta: "fixture", url: "",
  sello: { version: 1, plantilla: "pacta/prestamo@1.2.0", compromiso: await calcularCompromiso(doc, sal) },
};
const resolver = async ref => {
  assert.deepEqual(ref, esperado);
  return { red: esperado.red, anclaje };
};
assert.equal((await verificarRespaldoIndependiente(respaldo, esperado, resolver)).estado, "verificado");
const cambiado = { ...respaldo, documento: { ...doc, texto: "Contenido alterado" } };
assert.equal((await verificarRespaldoIndependiente(cambiado, esperado, resolver)).estado, "no_coincide");
assert.equal((await verificarRespaldoIndependiente(respaldo, esperado, async () => null)).estado, "sin_evidencia");
console.log("Pacta tarball: original, alterado y fuente indisponible comprobados sin red.");
