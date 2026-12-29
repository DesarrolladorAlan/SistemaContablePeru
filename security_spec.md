# Especificación de Seguridad — LibrosPE

## Invariantes de datos
1. Todo contribuyente (`/taxpayers/{taxpayerId}`) pertenece exclusivamente al `ownerId` autenticado con correo verificado (`request.auth.token.email_verified == true`).
2. Ninguna subcolección (`accounts`, `sales`, `purchases`, `nonResidentPurchases`, `journalEntries`, `cashBankMovements`, `sunatProposals`, `sunatLogs`, `exportLogs`) puede leerse o escribirse sin comprobar simultáneamente que el usuario autenticado es dueño del documento padre `/taxpayers/{taxpayerId}`.
3. Ninguna credencial SOL en texto plano se almacena en Firestore ni se devuelve en respuestas HTTP; el servidor cifra usando AES-256-GCM.
4. Todo `list` verifica `resource.data.ownerId == request.auth.uid`.
5. Todos los IDs de ruta cumplen `^[a-zA-Z0-9_\-]+$` y longitud `<= 128`.
6. Los campos `ownerId` y `createdAt` son inmutables tras la creación.
7. Los campos de fecha de servidor (`createdAt`, `updatedAt`) se validan estrictamente contra `request.time`.

## Dirty Dozen (12 payloads adversarios esperados como `PERMISSION_DENIED`)
1. Crear contribuyente con `ownerId` de otro usuario.
2. Crear contribuyente con campo sombra `isAdmin: true`.
3. Crear contribuyente con RUC inválido (`12345`).
4. Crear contribuyente con `createdAt` falsificado del cliente.
5. Listar `/taxpayers` sin filtro `ownerId == uid`.
6. Leer `/taxpayers/{otherId}/sales/{saleId}` de otro usuario.
7. Crear venta en un contribuyente ajeno.
8. Actualizar `ownerId` en un contribuyente existente.
9. Actualizar contribuyente con campo no permitido (`shadowField: "x"`).
10. Actualizar `taxBase` de una compra con tipo string en lugar de number.
11. Crear registro en `/sscoEntries` con `id` de 500 caracteres o caracteres inválidos.
12. Escribir con `email_verified: false`.
