# Decisión: facturación e integración con ARCA

**Ubicación sugerida:** `docs/decisiones/arca-facturacion.md`\
**Estado:** Documento de referencia para el diseño del sistema\
**Alcance:** Facturación de kioscos y múltiples sucursales en Argentina.

> Este documento resume criterios generales de ARCA para orientar el
> desarrollo. No reemplaza el análisis de la situación fiscal particular
> de cada contribuyente ni la consulta de la normativa vigente. Antes de
> habilitar producción, validar requisitos, alícuotas, autorizaciones y
> excepciones con ARCA y/o un profesional contable.

## 1. Tipos de comprobantes según el contribuyente y el receptor

La clase del comprobante depende de la condición fiscal del emisor y del
receptor.

  -----------------------------------------------------------------------
  Emisor            Consumidor final  Monotributista    Responsable
                    / exento                            inscripto
  ----------------- ----------------- ----------------- -----------------
  Responsable       Factura B         Factura A, con la Factura A, si
  inscripto en IVA                    leyenda legal     está habilitado
                                      correspondiente   

  Monotributista    Factura C         Factura C         Factura C

  Sujeto exento en  Factura C         Factura C         Factura C
  IVA                                                   
  -----------------------------------------------------------------------

Consideraciones:

-   El monotributista emite comprobantes clase C en operaciones
    nacionales. Para exportaciones corresponde la clase E.
-   El responsable inscripto emite B a consumidores finales y sujetos
    exentos/no alcanzados, y A a responsables inscriptos o
    monotributistas, según la autorización que tenga.
-   La factura A puede tener modalidades o leyendas especiales: "Pago en
    CBU informada" u "Operación sujeta a retención".
-   La factura A emitida a un monotributista debe incluir la leyenda
    exigida por la Ley 27.618.
-   Para exportaciones existen comprobantes clase E. Hay clases
    especiales para operaciones particulares, por ejemplo la T para
    determinados servicios de alojamiento a turistas extranjeros.

Para un kiosco que vende al público, el caso habitual será factura C si
el titular es monotributista o factura B si es responsable inscripto. La
clase definitiva debe determinarse por la condición fiscal real del
emisor y del receptor.

## 2. Autorización de comprobantes por Web Service

Para emitir comprobantes electrónicos desde el sistema se utiliza
principalmente:

-   **WSAA (Web Service de Autenticación y Autorización):** autentica al
    contribuyente y entrega un Ticket de Acceso (TA), compuesto por
    Token y Sign.
-   **WSFEv1 (Web Service de Factura Electrónica):** recibe los datos
    del comprobante y solicita a ARCA su autorización.

Flujo general:

1.  El contribuyente obtiene y administra su certificado digital y clave
    privada.
2.  El certificado se asocia/autorizada para utilizar el servicio de
    facturación correspondiente.
3.  El backend solicita a WSAA un TA para el servicio de facturación.
4.  El backend consulta el último número autorizado para el punto de
    venta y tipo de comprobante.
5.  Envía a WSFEv1 los datos requeridos: punto de venta, tipo y número
    de comprobante, fecha, identificación del receptor, importes,
    IVA/tributos y, cuando corresponda, comprobantes asociados.
6.  ARCA responde con autorización o rechazo. Si autoriza, devuelve el
    CAE y su vencimiento.
7.  El sistema persiste la solicitud, la respuesta, el CAE, su
    vencimiento y los datos definitivos del comprobante.

### Certificado y CUIT

-   La identidad fiscal que emite es el contribuyente identificado por
    su CUIT.
-   Cada contribuyente que emita debe tener una autorización válida para
    operar con el servicio. En un sistema que opera para varios CUIT,
    las credenciales y autorizaciones deben mantenerse separadas por
    contribuyente.
-   Un proveedor de software puede operar en representación de un
    contribuyente cuando se hayan configurado las
    relaciones/delegaciones y autorizaciones correspondientes.
-   El certificado no se crea por cada factura ni por cada punto de
    venta. Tampoco debe suponerse que se necesita un certificado
    diferente por sucursal: la configuración depende del CUIT y de las
    autorizaciones del servicio.

La clave privada y los archivos de certificado son secretos: deben
almacenarse cifrados o en un gestor seguro, nunca en el frontend,
repositorio Git o logs.

### Punto de venta

-   Es un identificador numérico de hasta cinco dígitos en la numeración
    del comprobante.
-   Debe estar dado de alta en ARCA para la modalidad de emisión que se
    utilizará.
-   La numeración es independiente por punto de venta y tipo de
    comprobante.
-   El punto de venta fiscal no debe confundirse con el ID interno de
    una sucursal.
-   Una sucursal puede necesitar uno o más puntos de venta según sus
    modalidades y configuración. No se debe asignar automáticamente un
    punto de venta por local sin verificar el esquema fiscal del
    contribuyente.

Formato ilustrativo: `00002-00000125` (punto de venta 00002, comprobante
00000125).

### CAE

El CAE (Código de Autorización Electrónico) es la autorización que ARCA
otorga a un comprobante concreto. No es el certificado digital ni el TA.
Se debe guardar junto con el número, tipo, punto de venta, fecha y
vencimiento. Una solicitud rechazada no debe marcarse como comprobante
autorizado.

### WSFEv1 y detalle de productos

WSFEv1 permite autorizar comprobantes electrónicos y enviar importes y
datos tributarios, pero no es un servicio de detalle completo de cada
ítem de venta. Si el caso requiere informar el detalle de
productos/servicios a ARCA, evaluar WSMTXCA y sus requisitos. El sistema
de gestión debe conservar siempre su propio detalle de artículos.

## 3. Entorno de pruebas y producción

ARCA separa homologación (testing) y producción.

  -----------------------------------------------------------------------
  Aspecto                 Homologación            Producción
  ----------------------- ----------------------- -----------------------
  Objetivo                Desarrollo y pruebas    Operaciones reales

  Certificado             Certificado de prueba   Certificado de
                                                  producción

  Autenticación           WSAA de homologación    WSAA de producción

  Facturación             WSFEv1 de homologación  WSFEv1 de producción

  Validez fiscal          No usar como factura    Comprobante autorizado
                          comercial real          con validez fiscal
  -----------------------------------------------------------------------

Proceso recomendado:

1.  Gestionar acceso al ambiente de homologación y generar el
    certificado de prueba mediante el mecanismo habilitado por ARCA
    (WSASS).
2.  Asociar el certificado al servicio de homologación correspondiente.
3.  Implementar autenticación WSAA y llamadas a WSFEv1 en homologación.
4.  Probar facturas A/B/C según corresponda, notas de crédito, rechazos,
    errores de validación, vencimiento/renovación del TA y reintentos.
5.  Verificar que la aplicación no duplique comprobantes ante timeouts:
    antes de reintentar una autorización, consultar el estado/número
    autorizado según el procedimiento del servicio.
6.  Para salir a producción, gestionar certificado y autorizaciones de
    producción, configurar endpoints y secretos separados y realizar
    pruebas controladas.

Endpoints habituales de WSFEv1:

-   Homologación: `https://wswhomo.afip.gov.ar/wsfev1/service.asmx`
-   Producción: `https://servicios1.afip.gov.ar/wsfev1/service.asmx`

No mezclar certificados, TA, endpoints ni datos entre ambientes.

## 4. Notas de crédito por anulaciones y devoluciones

Una factura electrónica autorizada no se borra ni se elimina de ARCA.
Para revertir una operación, total o parcialmente, se emite una nota de
crédito relacionada con el comprobante original.

Ejemplos:

-   Cancelación de una venta: nota de crédito total.
-   Devolución de parte de la mercadería: nota de crédito parcial.
-   Devolución completa: nota de crédito total.
-   Descuento o bonificación posterior: nota de crédito por el importe
    correspondiente.
-   Factura duplicada: nota de crédito para revertir el comprobante
    duplicado.

Proceso por Web Service:

1.  Identificar la factura original.
2.  Crear una nota de crédito de la clase que corresponda a la operación
    original.
3.  Informar punto de venta, tipo y número de la nota de crédito,
    importes e información fiscal requerida.
4.  Vincular la factura original mediante `CbtesAsoc` (tipo, punto de
    venta y número del comprobante asociado).
5.  Solicitar autorización a WSFEv1.
6.  Guardar la respuesta, CAE y vencimiento, y relacionar la nota de
    crédito con la factura original.

La nota de crédito debe emitirla el mismo contribuyente emisor de la
operación original y cumplir los requisitos de asociación y clase
aplicables. No se debe borrar ni sobrescribir la factura original en la
base de datos.

## 5. Dos negocios o sucursales con el mismo CUIT

Si dos kioscos pertenecen al mismo contribuyente, ambos facturan con el
mismo CUIT. Pueden utilizar puntos de venta diferentes para distinguir
sus series de comprobantes, siempre que estén correctamente dados de
alta.

Ejemplo ilustrativo:

  Dato             Kiosco Centro      Kiosco Norte
  ---------------- ------------------ ------------------
  CUIT emisor      El mismo CUIT      El mismo CUIT
  Punto de venta   00001              00002
  Factura          C 00001-00000125   C 00002-00000038

Puntos importantes:

-   No son dos contribuyentes: fiscalmente existe un único emisor.
-   No se necesita un CUIT ni un certificado por local por el solo hecho
    de tener sucursales.
-   El mismo contribuyente puede utilizar su configuración de
    autenticación para los puntos de venta que tenga habilitados.
-   El punto de venta debe estar registrado y corresponder a la
    modalidad de emisión. La numeración debe controlarse separadamente
    por punto de venta y tipo de comprobante.
-   En el software, `branch_id` (sucursal) y `sales_point` (punto de
    venta ARCA) deben ser campos diferentes.
-   Si los locales pertenecen a CUIT distintos, cada contribuyente debe
    emitir con su propia identidad fiscal y autorización, aunque todos
    sean administrados desde una misma cuenta de la plataforma.

## 6. ¿Un kiosco está obligado a utilizar controlador fiscal?

Como regla general, los responsables inscriptos, sujetos exentos en IVA
y monotributistas alcanzados deben utilizar facturación electrónica y/o
controlador fiscal de nueva tecnología. Pueden optar por una modalidad o
utilizar ambas, sin perjuicio de excepciones y regímenes específicos.

Por lo tanto, un kiosco no está obligado automáticamente a comprar un
controlador fiscal por el hecho de tener un local físico: puede utilizar
facturación electrónica si cumple las condiciones aplicables.

Consideraciones:

-   Un controlador fiscal es un equipo homologado y habilitado por ARCA;
    no es una impresora térmica común.
-   Si el comercio utiliza controlador fiscal, la integración depende
    del equipo, su homologación y el procedimiento de habilitación.
-   Algunas operaciones o regímenes requieren exclusivamente factura
    electrónica. Deben revisarse las excepciones antes de definir la
    modalidad.
-   Debe existir un método de resguardo ante contingencias según las
    reglas de ARCA.

## 7. Implicancias para el sistema de gestión de kioscos

El modelo debe separar:

-   **Organización/dueño:** usuario o entidad que administra los
    locales.
-   **Contribuyente:** persona o entidad identificada por CUIT y
    condición fiscal.
-   **Sucursal:** local físico administrado por el sistema.
-   **Punto de venta ARCA:** serie fiscal de emisión, asociada al
    contribuyente y a una modalidad.
-   **Credenciales ARCA:** certificado, clave privada y autorizaciones
    del contribuyente, separadas por ambiente.
-   **Comprobante:** factura o nota de crédito emitida, con tipo, punto
    de venta, número, CAE y vencimiento.

Reglas técnicas mínimas:

-   Nunca compartir credenciales entre CUIT distintos.
-   No guardar claves privadas en el frontend ni en el repositorio.
-   Separar estrictamente homologación y producción.
-   Controlar concurrencia y numeración por CUIT + punto de venta + tipo
    de comprobante.
-   Diseñar reintentos idempotentes y reconciliación ante timeouts para
    evitar duplicados.
-   Conservar facturas y notas de crédito como registros inmutables
    relacionados.
-   No asumir que cada sucursal equivale a un CUIT o que cada sucursal
    requiere automáticamente un punto de venta.

## 8. Fuentes oficiales

Consultar siempre la documentación vigente de ARCA:

-   [Clases de comprobantes según emisor y
    receptor](https://www.arca.gob.ar/facturacion/regimen-general/comprobantes.asp)
-   [Comprobantes y modalidades de
    emisión](https://www.arca.gob.ar/facturacion/comprobantes/)
-   [Factura electrónica vs. controlador
    fiscal](https://www.arca.gob.ar/facturacion/comprobantes/fe-vs-cf.asp)
-   [Comprobantes para
    monotributistas](https://www.arca.gob.ar/facturacion/monotributo/comprobantes.asp)
-   [Modalidades de facturación para
    monotributistas](https://www.arca.gob.ar/facturacion/monotributo/modalidades.asp)
-   [Manual del desarrollador
    WSFEv1](https://www.arca.gob.ar/ws/documentacion/manuales/manual-desarrollador-ARCA-COMPG.pdf)

------------------------------------------------------------------------

**Criterio de cierre:** este documento responde qué comprobantes
corresponden a monotributistas y responsables inscriptos, cómo se
autentica y solicita autorización por Web Service, cómo se separan
homologación y producción, cómo se emiten notas de crédito, cómo se
representan sucursales bajo un mismo CUIT y qué alternativas existen
frente al controlador fiscal.
