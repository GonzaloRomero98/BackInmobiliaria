import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { RolUsuario } from "../../rol/rol.enum";
import { ROL_KEY } from "../decorator/rol.decorator";

@Injectable()
export class RolesGuard implements CanActivate{
    constructor(private readonly reflector:Reflector){}

    canActivate(context: ExecutionContext): boolean {
        const rolesRequeridos = this.reflector.getAllAndOverride<RolUsuario[]>(
            ROL_KEY,
            [context.getHandler(), context.getClass()],
        );

        // Cerrado por defecto: una ruta con RolesGuard pero sin @Roles no queda abierta a cualquier rol.
        if(!rolesRequeridos?.length){
            return false;
        }

        const {user}= context.switchToHttp().getRequest();
        return rolesRequeridos.includes(user.rol); 
    }
}