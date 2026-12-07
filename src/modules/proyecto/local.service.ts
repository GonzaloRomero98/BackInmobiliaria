import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Not, Raw, Repository } from "typeorm";
import { Local } from "./entities/local.entity";
import { Proyecto } from "./entities/proyecto.entity";
import { CrearLocalDto } from "./dto/crearLocal.dto";
import { ActualizarLocalDto } from "./dto/actualizarLocal.dto";
import { Solicitud } from "../solicitud/entities/solicitud.entity";
import { EstadoLocal } from "./proyecto.enum";

// Orden natural del número del plano: "2" antes de "10", "2A" después de "2".
const compararNumero = (a:string, b:string) => a.localeCompare(b, 'es', {numeric:true, sensitivity:'base'});

@Injectable()
export class LocalService{
    constructor(
        @InjectRepository(Local)
        private readonly localRepository:Repository<Local>,
        @InjectRepository(Proyecto)
        private readonly proyectoRepository:Repository<Proyecto>,
    ){}

    async listarPublicos(idProyecto:string):Promise<Local[]>{
        if(!await this.proyectoRepository.exists({where:{id:idProyecto, activo:true, esStripCenter:true}})){
            throw new NotFoundException('El strip center no fue encontrado');
        }
        const locales = await this.localRepository.find({where:{proyecto:{id:idProyecto}}});
        return locales.sort((a, b) => compararNumero(a.numero, b.numero));
    }

    // Para el panel: también los de strip centers despublicados.
    async listar(idProyecto?:string):Promise<Local[]>{
        const locales = await this.localRepository.find({
            where:idProyecto ? {proyecto:{id:idProyecto}} : {},
            relations:{proyecto:true},
            loadEagerRelations:false,
        });
        return locales.sort((a, b) => compararNumero(a.proyecto.nombre, b.proyecto.nombre) || compararNumero(a.numero, b.numero));
    }

    async crear(idProyecto:string, dto:CrearLocalDto):Promise<Local>{
        const proyecto = await this.proyectoRepository.findOne({where:{id:idProyecto}, loadEagerRelations:false});
        if(!proyecto){
            throw new NotFoundException('El proyecto no fue encontrado');
        }
        if(!proyecto.esStripCenter){
            throw new BadRequestException('Solo un strip center tiene locales');
        }
        await this.exigirNumeroLibre(idProyecto, dto.numero);
        return this.localRepository.save(this.localRepository.create({...dto, proyecto}));
    }

    async actualizar(id:string, dto:ActualizarLocalDto):Promise<Local>{
        const local = await this.localRepository.findOne({where:{id}, relations:{proyecto:true}, loadEagerRelations:false});
        if(!local){
            throw new NotFoundException('El local no fue encontrado');
        }
        if(dto.numero !== undefined && dto.numero !== local.numero){
            await this.exigirNumeroLibre(local.proyecto.id, dto.numero, id);
        }
        Object.assign(local, dto);
        return this.localRepository.save(local);
    }

    // Un local consultado no se borra, igual que un modelo con solicitudes (la FK lo rechazaría con un 500).
    async eliminar(id:string):Promise<void>{
        if(await this.localRepository.manager.exists(Solicitud, {where:{local:{id}}})){
            throw new ConflictException('El local tiene solicitudes de clientes y no se puede eliminar');
        }
        const {affected} = await this.localRepository.delete({id});
        if(!affected){
            throw new NotFoundException('El local no fue encontrado');
        }
    }

    // Lo marca el ejecutivo cuando el arriendo se cierra fuera del sistema. El UPDATE condicionado hace que un doble clic
    // (o dos personas a la vez) cambie el estado una sola vez y el segundo reciba 409.
    async cambiarEstado(id:string, estado:EstadoLocal):Promise<Local>{
        const local = await this.localRepository.findOne({where:{id}, relations:{proyecto:true}, loadEagerRelations:false});
        if(!local){
            throw new NotFoundException('El local no fue encontrado');
        }
        const {affected} = await this.localRepository.update({id, estado:Not(estado)}, {estado});
        if(!affected){
            throw new ConflictException(`El local ya está ${estado === EstadoLocal.ARRENDADO ? 'arrendado' : 'disponible'}`);
        }
        return {...local, estado};
    }

    // Sin distinguir mayúsculas, igual que el índice único UQ_local_proyecto_numero. Si dos guardados pasan a la vez,
    // el índice rechaza el segundo y DuplicadoFilter responde 409.
    private async exigirNumeroLibre(idProyecto:string, numero:string, excluirId?:string){
        const otro = await this.localRepository.findOne({
            where:{proyecto:{id:idProyecto}, numero:Raw((columna) => `LOWER(${columna}) = LOWER(:numero)`, {numero})},
            loadEagerRelations:false,
        });
        if(otro && otro.id !== excluirId){
            throw new ConflictException(`Ya existe el local «${numero}» en este strip center`);
        }
    }
}
