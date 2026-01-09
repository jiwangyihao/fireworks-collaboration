/// <reference types="vite/client" />

declare module "*.vue" {
  import type { DefineComponent } from "vue";
  const component: DefineComponent<{}, {}, any>;
  export default component;
}

declare module "@guolao/vue-monaco-editor" {
  import { DefineComponent } from "vue";
  export const VueMonacoDiffEditor: DefineComponent<any, any, any>;
  export const VueMonacoEditor: DefineComponent<any, any, any>;
  export const loader: {
    config: (options: any) => void;
  };
}
