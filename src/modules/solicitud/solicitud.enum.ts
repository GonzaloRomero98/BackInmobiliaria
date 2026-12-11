export enum OrigenSolicitud{
    WEB = 'WEB',
    SALA_VENTAS = 'SALA_VENTAS',
    TELEFONO = 'TELEFONO',
    WHATSAPP = 'WHATSAPP',
}

export const ETIQUETA_ORIGEN: Record<OrigenSolicitud, string> = {
    WEB: 'Web', SALA_VENTAS: 'Sala de ventas', TELEFONO: 'Teléfono', WHATSAPP: 'WhatsApp',
};

export enum EstadoVisita{
    POR_CONFIRMAR = 'POR_CONFIRMAR',
    CONFIRMADA = 'CONFIRMADA',
    ASISTIO = 'ASISTIO',
    NO_ASISTIO = 'NO_ASISTIO',
}

export const ETIQUETA_VISITA: Record<EstadoVisita, string> = {
    POR_CONFIRMAR: 'Por confirmar', CONFIRMADA: 'Confirmada', ASISTIO: 'Asistió', NO_ASISTIO: 'No asistió',
};

export enum MotivoDescarte{
    PRECIO = 'PRECIO',
    CREDITO = 'CREDITO',
    UBICACION = 'UBICACION',
    OTRA_OPCION = 'OTRA_OPCION',
    NO_RESPONDE = 'NO_RESPONDE',
    OTRO = 'OTRO',
    DEVUELTA = 'DEVUELTA',
}

export const ETIQUETA_MOTIVO_DESCARTE: Record<MotivoDescarte, string> = {
    PRECIO: 'Precio', CREDITO: 'No califica al crédito', UBICACION: 'Ubicación',
    OTRA_OPCION: 'Compró o arrendó en otro lado', NO_RESPONDE: 'No responde', OTRO: 'Otro', DEVUELTA: 'Devuelta por no pago',
};

// Se calcula con lo que ya registra el ejecutivo (ver etapa.ts); no se guarda.
export enum EtapaSolicitud{
    NUEVO = 'NUEVO',
    CONTACTADO = 'CONTACTADO',
    VISITO = 'VISITO',
    COTIZADO = 'COTIZADO',
    RESERVO = 'RESERVO',
    DESCARTADO = 'DESCARTADO',
}

export const ETIQUETA_ETAPA: Record<EtapaSolicitud, string> = {
    NUEVO: 'Nuevo', CONTACTADO: 'Contactado', VISITO: 'Visitó', COTIZADO: 'Cotizado', RESERVO: 'Reservó', DESCARTADO: 'Descartado',
};
