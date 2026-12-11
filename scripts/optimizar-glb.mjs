// Optimiza un modelo 3D antes de subirlo al panel: une materiales y mallas repetidos, simplifica sin cambiar
// la forma, pasa las texturas a WebP de máximo 2048 px y comprime con Draco.
// Uso: npm run optimizar-glb -- ruta/al/modelo.glb   ->   deja ruta/al/modelo.optimizado.glb
// Es .mjs y no .ts porque gltf-transform solo se publica como ESM y ts-node corre en CommonJS en este proyecto.
// Sin Meshopt ni KTX2 a propósito: el recorrido (RecorridoInterior.tsx) solo trae el cargador de Draco.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, draco, join, prune, simplify, textureCompress, weld } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { statSync } from 'node:fs';
import { parse, join as unirRuta } from 'node:path';

// Nodos vacíos que usa el recorrido interior. prune los borraría si no se le pide conservar las hojas.
const NODOS_DEL_RECORRIDO = ['Entrada', 'Piso2'];

const entrada = process.argv[2];
if (!entrada || !/\.(glb|gltf)$/i.test(entrada)) {
    console.error('Uso: npm run optimizar-glb -- ruta/al/modelo.glb');
    process.exit(1);
}
const { dir, name } = parse(entrada);
const salida = unirRuta(dir, `${name}.optimizado.glb`);

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
    'draco3d.decoder': await draco3d.createDecoderModule(),
    'draco3d.encoder': await draco3d.createEncoderModule(),
});

const triangulos = (doc) => doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives())
    .filter((p) => p.getMode() === 4)
    .reduce((t, p) => t + ((p.getIndices() ?? p.getAttribute('POSITION'))?.getCount() ?? 0) / 3, 0);
const nombresDeNodos = (doc) => new Set(doc.getRoot().listNodes().map((n) => n.getName()));
const resumen = (doc) => `${doc.getRoot().listMeshes().length} mallas, ${doc.getRoot().listMaterials().length} materiales, ${Math.round(triangulos(doc)).toLocaleString('es-CL')} triángulos`;
const mb = (ruta) => `${(statSync(ruta).size / 1024 / 1024).toLocaleString('es-CL', { maximumFractionDigits: 2 })} MB`;

const doc = await io.read(entrada);
const antes = resumen(doc);
const nodosAntes = nombresDeNodos(doc);

await MeshoptSimplifier.ready;
await doc.transform(
    dedup(),
    join({ cleanup: false }),
    weld(),
    // error 0,0001 = una décima de milímetro por metro del modelo: quita vértices sobrantes sin mover muros.
    simplify({ simplifier: MeshoptSimplifier, ratio: 0, error: 0.0001 }),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [2048, 2048] }),
    prune({ keepLeaves: true }),
    draco(),
);

const perdidos = NODOS_DEL_RECORRIDO.filter((n) => nodosAntes.has(n) && !nombresDeNodos(doc).has(n));
if (perdidos.length) {
    console.error(`Se perdieron los nodos ${perdidos.join(', ')}: no se guardó el archivo.`);
    process.exit(1);
}

await io.write(salida, doc);
console.log(`Antes:   ${mb(entrada)} · ${antes}`);
console.log(`Después: ${mb(salida)} · ${resumen(doc)}`);
console.log(`Listo: ${salida}`);
const faltan = NODOS_DEL_RECORRIDO.filter((n) => !nodosAntes.has(n));
if (faltan.includes('Entrada')) console.warn('Aviso: no tiene un nodo "Entrada"; el recorrido interior empezará en el centro de la planta.');
