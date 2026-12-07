import { OmitType, PartialType } from "@nestjs/swagger";
import { CrearProyectoDto } from "./crearProyecto.dto";

// esStripCenter se fija al crear; si llega aquí, la ValidationPipe (whitelist) lo descarta.
export class ActualizarProyectoDto extends PartialType(OmitType(CrearProyectoDto, ['esStripCenter'] as const)){}
