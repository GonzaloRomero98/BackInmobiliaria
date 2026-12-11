import { IsInt, Max, Min } from "class-validator";

export class FijarArriendoDto{
    // Pesos al mes, entero.
    @IsInt()
    @Min(1)
    @Max(100000000)
    renta:number;
}
