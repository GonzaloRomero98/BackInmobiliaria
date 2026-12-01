import { CanActivate, Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

// El registro público de propietarios está cerrado salvo REGISTRO_PROPIETARIOS=abierto. Responde 404, como una ruta que no existe.
@Injectable()
export class RegistroAbiertoGuard implements CanActivate{
    constructor(private readonly config: ConfigService){}

    canActivate(): boolean {
        if(this.config.get<string>('REGISTRO_PROPIETARIOS') !== 'abierto'){
            throw new NotFoundException();
        }
        return true;
    }
}
