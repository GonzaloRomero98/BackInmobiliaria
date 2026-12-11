export enum TipoOperacion{
    VENTA = 'VENTA',
    ARRIENDO = 'ARRIENDO'
}

export enum Moneda{
    UF='UF',
    CLP='CLP'
}

export enum EstadoModelo{
    DISPONIBLE='DISPONIBLE',
    RESERVADO='RESERVADO',
    VENDIDO='VENDIDO'
}

// Estado comercial calculado desde los contadores de unidades. Una casa en arriendo no está libre para la venta,
// pero si alguna está disponible para arrendar el modelo se sigue ofreciendo.
export function calcularEstado(unidades:number, reservadas:number, vendidas:number, enArriendo = 0, arriendoDisponibles = 0):EstadoModelo{
    if(unidades - reservadas - vendidas - enArriendo > 0 || arriendoDisponibles > 0) return EstadoModelo.DISPONIBLE;
    return reservadas > 0 ? EstadoModelo.RESERVADO : EstadoModelo.VENDIDO;
}

export enum TipoVivienda{
    CASA='CASA',
    DEPARTAMENTO='DEPARTAMENTO'
}

export const SUBSIDIOS = ['DS1', 'DS19'] as const;
