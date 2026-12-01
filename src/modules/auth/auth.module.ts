import { Module } from "@nestjs/common";
import { UsuarioModule } from "../usuario/usuario.module";
import { PassportModule } from "@nestjs/passport";
import { JwtModule } from "@nestjs/jwt";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { JwtStrategy } from "./strategy/jwt.strategy";
import { UsuarioController } from "../usuario/usuario.controller";
import { TypeOrmModule } from "@nestjs/typeorm";
import { SesionCerrada } from "./entities/sesionCerrada.entity";
import { Usuario } from "../usuario/entities/usuario.entity";
import { RolModule } from "../rol/rol.module";
import { CorreoService } from "../correo/correo.service";

@Module({
    imports:[UsuarioModule, RolModule, TypeOrmModule.forFeature([SesionCerrada, Usuario]),
        PassportModule.register({defaultStrategy:'jwt'}), 
        JwtModule.registerAsync({
            imports:[ConfigModule],
            inject:[ConfigService],
            useFactory: (config: ConfigService)=>({
                secret: config.get<string>('JWT_SECRET'),
                signOptions:{expiresIn: config.get('JWT_EXPIRES_IN')|| '8h'}
            }),
        }),
    ],
    // UsuarioController va aquí para evitar una dependencia circular entre UsuarioModule y AuthModule.
    controllers:[AuthController, UsuarioController],
    // CorreoService se exporta para que el registro y el formulario de solicitudes compartan una sola instancia
    // y, con ella, un solo tope diario de correos del sitio público.
    providers:[AuthService, JwtStrategy, CorreoService],
    exports:[PassportModule, JwtModule, CorreoService]
})

export class AuthModule {}