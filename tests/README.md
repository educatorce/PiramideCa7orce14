# Verificación

Ejecutar desde la raíz del repositorio, con Node.js:

```sh
node tests/performance.cjs
node tests/lifecycle.cjs
node tests/tracking.cjs
node tests/capture.cjs
node tests/microphone.cjs
```

Las pruebas usan cámaras, reloj, renderizador y detector simulados. Comprueban la adaptación sostenida de calidad, la cadencia de 30 FPS con pantallas de 60/90/120 Hz, la alternativa sin requestVideoFrameCallback y con callbacks detenidos, la inicialización lenta del modelo, el espacio entre detecciones para dibujar, el seguimiento a 30 Hz cuando el detector alcanza, la respuesta del movimiento en un fotograma, la exclusión de detecciones simultáneas, la liberación y reactivación de cámara, los permisos de micrófono y la resolución fija por video.

Para validar rendimiento y compatibilidad reales, probar en Safari/iPhone, Chrome/Android y escritorio: iniciar, mover cabeza y ojos, grabar con audio, revisar, volver a grabar, cambiar cámara y ocultar/restaurar la pestaña. Verificar también con permisos rechazados. Las pruebas simuladas no certifican rendimiento de GPU, codificación ni permisos de cada navegador.

Para verificar un archivo real en un navegador, abrir `tests/recording.html` desde el servidor y pulsar «Iniciar prueba». Genera un tono sintético, lo graba con el mismo módulo de captura y mide la señal decodificada en la vista previa. No usa permisos ni hardware de micrófono: comprueba la codificación y reproducción, pero no certifica la entrada de audio física del teléfono.

`tests/microphone.html` permite grabar la voz real sin cámara ni seguimiento y comparar la captura sin filtros con la predeterminada. Cada muestra y sus ajustes permanecen en el navegador. No solicita acceso al micrófono hasta pulsar Grabar. Usar esta prueba en el dispositivo afectado si el video contiene ruido o voz ininteligible.
