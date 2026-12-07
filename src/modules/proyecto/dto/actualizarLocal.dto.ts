import { PartialType } from "@nestjs/swagger";
import { CrearLocalDto } from "./crearLocal.dto";

// El estado no se edita aquí: tiene su propia ruta (PATCH /locales/:id/estado).
export class ActualizarLocalDto extends PartialType(CrearLocalDto){}
