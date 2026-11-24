-- CreateTable
CREATE TABLE "DemandaIncumplimientoGrave" (
    "demandaId" INTEGER NOT NULL,
    "fechaCartaDespido" TIMESTAMP(3),
    "fechaRecepcionCarta" TIMESTAMP(3),
    "medioComunicacion" TEXT,
    "fechaHechoImputado" TIMESTAMP(3),
    "hechosImputados" TEXT,
    "descargosTrabajador" TEXT,
    "antecedentesRespaldo" TEXT,
    "observacionesComunicacion" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DemandaIncumplimientoGrave_pkey" PRIMARY KEY ("demandaId")
);

-- AddForeignKey
ALTER TABLE "DemandaIncumplimientoGrave" ADD CONSTRAINT "DemandaIncumplimientoGrave_demandaId_fkey" FOREIGN KEY ("demandaId") REFERENCES "Demanda"("id") ON DELETE CASCADE ON UPDATE CASCADE;

