import { describe, expect, it } from "vitest";
import {
  armarRespaldo,
  calcularCompromiso,
  compararConSello,
  crearDocumento,
  firmarDocumento,
  generarSal,
  leerRespaldo,
  verificarRespaldoIndependiente,
  nuevaClaveContrato,
  type SelloEnCadena,
} from "../src";
import { PARAMS } from "./fixtures";

async function contratoFirmado() {
  let doc = crearDocumento({ parametros: PARAMS });
  doc = await firmarDocumento(doc, "acreedor", nuevaClaveContrato(), { tipo: "simulada", motivo: "test" });
  doc = await firmarDocumento(doc, "deudor", nuevaClaveContrato(), { tipo: "simulada", motivo: "test" });
  const sal = generarSal();
  const compromiso = await calcularCompromiso(doc, sal);
  const enCadena: SelloEnCadena = {
    sello: { version: 1, compromiso, plantilla: "pacta/prestamo@1.2.0" },
    tx: "t".repeat(64),
    ledger: 1,
    fecha: "2026-09-25T12:00:00Z",
    cuenta: "GINTEGRADOR",
    url: "",
  };
  return { doc, sal, enCadena };
}

describe("Verificador (sin red)", () => {
  it("coincide con el Documento y la Sal correctos", async () => {
    const { doc, sal, enCadena } = await contratoFirmado();
    const r = await compararConSello(doc, sal, enCadena);
    expect(r.coincide).toBe(true);
    expect(r.firmasValidas).toBe(true);
  });

  it("no coincide si cambia un dato o la Sal", async () => {
    const { doc, sal, enCadena } = await contratoFirmado();
    const alterado = { ...doc, parametros: { ...doc.parametros, monto: 1500000 } };
    expect((await compararConSello(alterado, sal, enCadena)).coincide).toBe(false);
    expect((await compararConSello(doc, generarSal(), enCadena)).coincide).toBe(false);
  });

  it("no coincide si el Sello calza pero las firmas no verifican o el texto no es el de la plantilla", async () => {
    const { doc, sal, enCadena } = await contratoFirmado();
    const firmaAjena = { ...doc, firmas: [doc.firmas[0], { ...doc.firmas[1], firma: doc.firmas[0].firma }] };
    const otroTexto = { ...doc, texto: doc.texto.replace("sin intereses", "con intereses") };
    for (const [falso, motivo] of [
      [firmaAjena, /firmas/],
      [otroTexto, /firmas|texto/],
    ] as const) {
      const sellado = { ...enCadena, sello: { ...enCadena.sello, compromiso: await calcularCompromiso(falso, sal) } };
      const r = await compararConSello(falso, sal, sellado);
      expect(r.coincide).toBe(false);
      expect(r.motivo).toMatch(motivo);
    }
  });

  it("rechaza entradas que no son un Documento o una Sal", async () => {
    const { doc, enCadena } = await contratoFirmado();
    expect((await compararConSello({ hola: 1 }, "00", enCadena)).motivo).toMatch(/Documento/);
    expect((await compararConSello(doc, "xyz", enCadena)).motivo).toMatch(/Sal/);
  });

  it("el respaldo del contrato ida y vuelta: armar, leer y verificar contra el Sello", async () => {
    const { doc, sal, enCadena } = await contratoFirmado();
    const archivo = JSON.stringify(armarRespaldo(doc, sal, enCadena.tx), null, 2);
    const p = leerRespaldo(archivo);
    expect(p.documento).toEqual(doc);
    expect(p.sal).toBe(sal);
    expect(p.tx).toBe(enCadena.tx);
    const r = await compararConSello(p.documento, p.sal, enCadena);
    expect(r.coincide).toBe(true);
    expect(r.firmasValidas).toBe(true);
  });

  it("rechaza un archivo que no es respaldo", async () => {
    const { doc } = await contratoFirmado();
    expect(() => leerRespaldo('{"a":1}')).toThrow(/respaldo/);
    expect(() => leerRespaldo("no es json")).toThrow(/respaldo/);
    expect(() => leerRespaldo(JSON.stringify(armarRespaldo(doc, "xyz", "t")))).toThrow(/respaldo/);
  });
});

describe("SDK consumer: independent verification", () => {
  const tx = "a".repeat(64);
  const expected = { red: "testnet", tx } as const;
  async function fixture() {
    const { doc, sal, enCadena } = await contratoFirmado();
    const respaldo = armarRespaldo(doc, sal, tx);
    const anclaje = { ...enCadena, tx };
    return { respaldo, anclaje };
  }

  it("passes only the independently scoped reference and validates a signed document", async () => {
    const { respaldo, anclaje } = await fixture();
    const r = await verificarRespaldoIndependiente(respaldo, expected, async ref => {
      expect(ref).toEqual(expected);
      expect(Object.keys(ref).sort()).toEqual(["red", "tx"]);
      respaldo.sal = "b".repeat(64); // Changes while awaiting must not change the snapshot.
      return { red: "testnet", anclaje };
    });
    expect(r.estado).toBe("verificado");
  });

  it("does not call the resolver for a substituted reference", async () => {
    const { respaldo } = await fixture();
    let called = false;
    const r = await verificarRespaldoIndependiente({ ...respaldo, tx: "b".repeat(64) }, expected, async () => {
      called = true; return null;
    });
    expect(r.estado).toBe("fuera_de_alcance");
    expect(called).toBe(false);
  });

  it("fails closed on malformed resolver payloads", async () => {
    const { respaldo, anclaje } = await fixture();
    for (const evidence of ["malformed", [], { red: "testnet" }, {
      red: "testnet", anclaje: { ...anclaje, sello: undefined },
    }]) {
      const resolver = async () => evidence as unknown as { red: "testnet"; anclaje: SelloEnCadena };
      expect((await verificarRespaldoIndependiente(respaldo, expected, resolver)).estado).toBe("sin_evidencia");
    }
  });

  it("distinguishes mismatch, unavailable and incorrect resolver scope", async () => {
    const { respaldo, anclaje } = await fixture();
    const verify = verificarRespaldoIndependiente;
    expect((await verify({ ...respaldo, sal: "b".repeat(64) }, expected, async () => ({
      red: "testnet", anclaje,
    }))).estado).toBe("no_coincide");
    expect((await verify(respaldo, expected, async () => { throw new Error("unavailable"); })).estado).toBe("sin_evidencia");
    expect((await verify(respaldo, expected, async () => ({ red: "mainnet", anclaje }))).estado).toBe("fuera_de_alcance");
    expect((await verify(respaldo, expected, async () => ({
      red: "testnet", anclaje: { ...anclaje, tx: "b".repeat(64) },
    }))).estado).toBe("fuera_de_alcance");
  });
});
