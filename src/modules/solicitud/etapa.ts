import { IsNull } from "typeorm";
import { Solicitud } from "./entities/solicitud.entity";
import { Reserva } from "../reserva/entities/reserva.entity";
import { ESTADOS_ACTIVOS } from "../reserva/reserva.enum";
import { EstadoVisita, EtapaSolicitud } from "./solicitud.enum";

type DatosEtapa = Pick<Solicitud, 'descartadoEn' | 'visitaEstado' | 'contactado'> & {reservas?: Pick<Reserva, 'estado'>[]};

export const tieneReservaActiva = (reservas?:Pick<Reserva, 'estado'>[]) =>
    !!reservas?.some((r) => (ESTADOS_ACTIVOS as string[]).includes(r.estado));

// Gana la primera que se cumple, de arriba hacia abajo.
export function calcularEtapa(solicitud:DatosEtapa, cotizada:boolean):EtapaSolicitud{
    if(solicitud.descartadoEn) return EtapaSolicitud.DESCARTADO;
    if(tieneReservaActiva(solicitud.reservas)) return EtapaSolicitud.RESERVO;
    if(cotizada) return EtapaSolicitud.COTIZADO;
    if(solicitud.visitaEstado === EstadoVisita.ASISTIO) return EtapaSolicitud.VISITO;
    if(solicitud.contactado) return EtapaSolicitud.CONTACTADO;
    return EtapaSolicitud.NUEVO;
}

// Pendiente = sin contactar y sin descartar. Lo usan la bandeja, el contador del menú y los paneles de inicio.
export const SIN_CONTACTAR = {contactado:false, descartadoEn:IsNull()};
