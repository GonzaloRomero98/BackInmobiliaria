import { OmitType, PartialType } from "@nestjs/swagger";
import { CrearModeloCasaDto } from "./CrearModeloCasa.dto";

// Las unidades se crean con el modelo y después se agregan o quitan desde la sección Unidades, no al editar.
export class ActualizarModeloCasaDto extends PartialType(OmitType(CrearModeloCasaDto, ['unidades', 'pisoDesde', 'pisoHasta', 'terminacion'] as const)){}
