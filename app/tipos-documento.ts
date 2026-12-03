// Tipos de soporte disponibles para tipificar. Edita esta lista para agregar o quitar tipos.
export type TipoDocumento = {
  codigo: string;
  descripcion: string;
};

export const TIPOS_DOCUMENTO: TipoDocumento[] = [
  { codigo: "HEV", descripcion: "Resumen de atención u hoja de evolución" },
  { codigo: "EPI", descripcion: "Epicrisis" },
  { codigo: "FEV", descripcion: "Factura de venta" },
  { codigo: "PDX", descripcion: "Resultado de procedimientos de apoyo diagnóstico" },
  { codigo: "DQX", descripcion: "Descripción quirúrgica" },
  { codigo: "RAN", descripcion: "Registro de anestesia" },
  { codigo: "CRC", descripcion: "Comprobante de recibido del usuario" },
  { codigo: "TAP", descripcion: "Traslado asistencial de pacientes" },
  { codigo: "TNA", descripcion: "Transporte no asistencial ambulatorio" },
  { codigo: "FAT", descripcion: "Factura de venta por cobro a SOAT y/o ADRES" },
  { codigo: "FMO", descripcion: "Factura de venta del material de osteosíntesis" },
  { codigo: "OPF", descripcion: "Orden o prescripción facultativa" },
  { codigo: "LDP", descripcion: "Lista de precios" },
  { codigo: "HAU", descripcion: "Hoja de atención de urgencias" },
  { codigo: "HAO", descripcion: "Hoja de atención odontológica" },
  { codigo: "HAM", descripcion: "Hoja de administración de medicamentos" },
  { codigo: "PDE", descripcion: "Evidencia del envío del trámite respectivo" },
];
