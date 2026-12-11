// Orden natural del número del plano: "2" antes de "10", "2A" después de "2".
export const ordenNatural = (a:string, b:string) => a.localeCompare(b, 'es', {numeric:true, sensitivity:'base'});

// Los siguientes números libres del proyecto: el mayor de los que son solo dígitos + 1, + 2...
// Los renombrados tipo "A-12" se ignoran. Se limita a 9 dígitos para no perder precisión con Number.
export function siguientesNumeros(existentes:string[], cantidad:number):string[]{
    const mayor = existentes.reduce((max, numero) => /^\d{1,9}$/.test(numero) ? Math.max(max, Number(numero)) : max, 0);
    return Array.from({length:cantidad}, (_, i) => String(mayor + 1 + i));
}

// Un departamento por piso: piso 3 con terminación "01" es el 301.
export function numerosDepto(pisoDesde:number, pisoHasta:number, terminacion:string):{numero:string, piso:number}[]{
    const pisos:{numero:string, piso:number}[] = [];
    for(let piso = pisoDesde; piso <= pisoHasta; piso++){
        pisos.push({numero:`${piso}${terminacion}`, piso});
    }
    return pisos;
}
