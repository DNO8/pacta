// Modified work for DNO8/pacta, Apache-2.0; uses the existing Sello v1 verifier.
import type { SelloEnCadena } from "./anclaje.js";
import { VERSION_SELLO } from "./sello.js";
import { compararConSello, type RespaldoContrato, type ResultadoVerificacion } from "./verificador.js";

export type ReferenciaIndependiente = Readonly<Pick<RespaldoContrato, "red" | "tx">>;
export type ResolverSello = (referencia: ReferenciaIndependiente) => Promise<
  { red: ReferenciaIndependiente["red"]; anclaje: SelloEnCadena } | null
>;
export type VerificacionIndependiente =
  | { estado: "fuera_de_alcance" | "sin_evidencia" }
  | { estado: "verificado" | "no_coincide"; resultado: ResultadoVerificacion };

/**
 * La referencia esperada debe llegar por un canal independiente del respaldo.
 * El integrador elige un resolver confiable; el SDK solo le entrega red y tx.
 * No prueba por sí mismo inclusión en el ledger ni identidad de las partes.
 */
export async function verificarRespaldoIndependiente(
  respaldo: RespaldoContrato,
  esperada: ReferenciaIndependiente,
  resolver: ResolverSello,
): Promise<VerificacionIndependiente> {
  const { red, tx } = esperada;
  if ((red !== "testnet" && red !== "mainnet") || !/^[a-f0-9]{64}$/.test(tx) ||
      respaldo.red !== red || respaldo.tx !== tx) return { estado: "fuera_de_alcance" };

  // Snapshot before external I/O; a consumer's mutable object cannot swap the
  // signed document or salt while the verification is waiting for the source.
  const { documento, sal, ledger, fecha, cuenta } = structuredClone(respaldo);
  let evidencia: Awaited<ReturnType<ResolverSello>>;
  try {
    evidencia = structuredClone(await resolver(Object.freeze({ red, tx })));
  } catch {
    return { estado: "sin_evidencia" };
  }
  if (!evidencia || (evidencia.red !== "testnet" && evidencia.red !== "mainnet"))
    return { estado: "sin_evidencia" };
  const anclaje = evidencia.anclaje;
  if (!anclaje || typeof anclaje !== "object" || typeof anclaje.tx !== "string" ||
      !/^[a-f0-9]{64}$/.test(anclaje.tx) ||
      !Number.isSafeInteger(anclaje.ledger) || anclaje.ledger < 1 ||
      typeof anclaje.fecha !== "string" || !Number.isFinite(Date.parse(anclaje.fecha)) ||
      typeof anclaje.cuenta !== "string" || typeof anclaje.url !== "string" ||
      anclaje.sello?.version !== VERSION_SELLO ||
      typeof anclaje.sello.plantilla !== "string" ||
      typeof anclaje.sello.compromiso !== "string" || !/^[a-f0-9]{64}$/.test(anclaje.sello.compromiso))
    return { estado: "sin_evidencia" };
  if (evidencia.red !== red || anclaje.tx !== tx) return { estado: "fuera_de_alcance" };
  const r = await compararConSello(documento, sal, anclaje, { ledger, fecha, cuenta });
  return {
    estado: r.coincide ? "verificado" : "no_coincide",
    resultado: { ...r, desde: r.coincide ? anclaje.fecha : null },
  };
}
