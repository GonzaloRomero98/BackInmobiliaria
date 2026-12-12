import { MigrationInterface } from "typeorm";
import { Inicial1792961995584 } from "./1792961995584-Inicial";
import { AuditoriaYConsentimiento1792962300589 } from "./1792962300589-AuditoriaYConsentimiento";
import { UbicacionYNormativa1792964432925 } from "./1792964432925-UbicacionYNormativa";
import { Modelo3dOpcional1793061559516 } from "./1793061559516-Modelo3dOpcional";
import { EstadoModelo1793150000000 } from "./1793150000000-EstadoModelo";
import { DatosComerciales1793300000000 } from "./1793300000000-DatosComerciales";
import { FotoPerfil1793400000000 } from "./1793400000000-FotoPerfil";
import { SalaVentasYVisita1793500000000 } from "./1793500000000-SalaVentasYVisita";
import { SesionesYAuditoriaInmutable1793600000000 } from "./1793600000000-SesionesYAuditoriaInmutable";
import { UnidadesYReservas1793700000000 } from "./1793700000000-UnidadesYReservas";
import { AuditoriaEncadenada1793800000000 } from "./1793800000000-AuditoriaEncadenada";
import { EventosModelo1793900000000 } from "./1793900000000-EventosModelo";
import { SeguimientoSolicitudes1794000000000 } from "./1794000000000-SeguimientoSolicitudes";
import { RetencionAuditoria1794100000000 } from "./1794100000000-RetencionAuditoria";
import { SesionesCerradas1794200000000 } from "./1794200000000-SesionesCerradas";
import { ReservaSinCascada1794300000000 } from "./1794300000000-ReservaSinCascada";
import { HorariosSala1794400000000 } from "./1794400000000-HorariosSala";
import { NombresUnicos1794500000000 } from "./1794500000000-NombresUnicos";
import { RestriccionesEIndices1794600000000 } from "./1794600000000-RestriccionesEIndices";
import { Arriendo1794700000000 } from "./1794700000000-Arriendo";
import { SeguimientoEjecutivo1794800000000 } from "./1794800000000-SeguimientoEjecutivo";
import { StripCenters1794900000000 } from "./1794900000000-StripCenters";
import { UnidadesIndividuales1795000000000 } from "./1795000000000-UnidadesIndividuales";
import { ArriendoUnidades1795100000000 } from "./1795100000000-ArriendoUnidades";
import { Camara3d1795200000000 } from "./1795200000000-Camara3d";
import { BeneficiosModelo1795300000000 } from "./1795300000000-BeneficiosModelo";

// Las migraciones se registran a mano y en orden. Al generar una nueva hay que agregarla aquí.
export const migraciones: (new () => MigrationInterface)[] = [
    Inicial1792961995584,
    AuditoriaYConsentimiento1792962300589,
    UbicacionYNormativa1792964432925,
    Modelo3dOpcional1793061559516,
    EstadoModelo1793150000000,
    DatosComerciales1793300000000,
    FotoPerfil1793400000000,
    SalaVentasYVisita1793500000000,
    SesionesYAuditoriaInmutable1793600000000,
    UnidadesYReservas1793700000000,
    AuditoriaEncadenada1793800000000,
    EventosModelo1793900000000,
    SeguimientoSolicitudes1794000000000,
    RetencionAuditoria1794100000000,
    SesionesCerradas1794200000000,
    ReservaSinCascada1794300000000,
    HorariosSala1794400000000,
    NombresUnicos1794500000000,
    RestriccionesEIndices1794600000000,
    Arriendo1794700000000,
    SeguimientoEjecutivo1794800000000,
    StripCenters1794900000000,
    UnidadesIndividuales1795000000000,
    ArriendoUnidades1795100000000,
    Camara3d1795200000000,
    BeneficiosModelo1795300000000,
];
