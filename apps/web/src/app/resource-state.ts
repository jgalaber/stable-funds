import { Component, input } from '@angular/core';
@Component({
  selector: 'app-resource-state', standalone: true,
  template: `
    @if (loading()) { <p class="loading" role="status"><span class="loading-dot" aria-hidden="true"></span>Consultando datos de este navegador…</p> }
    @if (error()) { <div class="notice danger" role="alert"><strong>No se ha podido cargar esta sección</strong><p>{{ error() }}</p><p>Recargue los datos locales en Datos para reintentar la lectura, o actualice el mercado si faltan precios.</p></div> }
  `,
})
export class ResourceStateComponent { readonly loading = input(false); readonly error = input<string | null>(null); }
