export enum EstadoReserva{
    RESERVADA='RESERVADA',
    VENDIDA='VENDIDA',
    ANULADA='ANULADA',
    DEVUELTA='DEVUELTA'
}

// Una reserva activa ocupa una unidad y protege la solicitud de los borrados.
export const ESTADOS_ACTIVOS = [EstadoReserva.RESERVADA, EstadoReserva.VENDIDA];

// Estados cuya solicitud no se borra: los activos y la devuelta por no pago (queda como historial).
export const ESTADOS_CONSERVADOS = [...ESTADOS_ACTIVOS, EstadoReserva.DEVUELTA];
