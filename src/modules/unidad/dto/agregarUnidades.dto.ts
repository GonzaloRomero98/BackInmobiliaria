import { BadRequestException } from "@nestjs/common";
import { IsInt, IsOptional, IsString, Matches, Max, Min } from "class-validator";
import type { PedidoUnidades } from "../unidad.service";

// Casa: solo cantidad. Departamento: pisoDesde, pisoHasta y terminación. Mezclar o faltar se revisa en aPedido().
export class AgregarUnidadesDto{
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(9999)
    cantidad?:number;

    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(200)
    pisoDesde?:number;

    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(200)
    pisoHasta?:number;

    @IsOptional()
    @IsString()
    @Matches(/^[0-9A-Za-z]{1,3}$/, {message:'La terminación debe tener de 1 a 3 letras o dígitos'})
    terminacion?:string;
}

export function aPedido(dto:AgregarUnidadesDto):PedidoUnidades{
    // IsOptional deja pasar null, que en el JSON es lo mismo que no mandar el campo.
    const cantidad = dto.cantidad ?? undefined;
    const pisoDesde = dto.pisoDesde ?? undefined;
    const pisoHasta = dto.pisoHasta ?? undefined;
    const terminacion = dto.terminacion ?? undefined;
    const hayRango = pisoDesde !== undefined || pisoHasta !== undefined || terminacion !== undefined;
    if(cantidad !== undefined && !hayRango){
        return {cantidad};
    }
    if(cantidad === undefined && pisoDesde !== undefined && pisoHasta !== undefined && terminacion !== undefined){
        if(pisoDesde > pisoHasta){
            throw new BadRequestException('El piso desde no puede ser mayor que el piso hasta');
        }
        return {pisoDesde, pisoHasta, terminacion};
    }
    throw new BadRequestException('Indica una cantidad o un rango de pisos con terminación');
}
