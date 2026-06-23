import { computed, createApp, onBeforeUnmount, onMounted, ref } from 'vue';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const app = createApp({
  template: `
    <div
      class="app-shell"
      :class="{ dragging: isDragging }"
      @dragenter.prevent="onDragEnter"
      @dragover.prevent="onDragOver"
      @dragleave.prevent="onDragLeave"
      @drop.prevent="onDrop"
    >
      <section class="panel">
        <div class="brand-block">
          <h1>Modeler</h1>
          <p class="lede">
            Drop a GLB file or load one from disk. Rotate, zoom, pan, then export the model.
          </p>
        </div>

        <div class="action-stack">
          <button class="button primary" type="button" @click="openPicker">Load GLB</button>
          <input
            ref="fileInput"
            class="file-input"
            type="file"
            accept=".glb,model/gltf-binary"
            @change="onFileChange"
          />
          <div class="export-grid">
            <button class="button" type="button" :disabled="!hasModel" @click="exportModel('obj')">
              Export OBJ
            </button>
            <button class="button" type="button" :disabled="!hasModel" @click="exportModel('stl')">
              Export STL
            </button>
            <button class="button" type="button" :disabled="!hasModel" @click="exportModel('glb')">
              Save GLB
            </button>
          </div>
        </div>

        <dl class="info-list">
          <div>
            <dt>Status</dt>
            <dd>{{ status }}</dd>
          </div>
          <div>
            <dt>File</dt>
            <dd>{{ fileLabel }}</dd>
          </div>
          <div>
            <dt>Controls</dt>
            <dd>Drag to orbit, wheel to zoom, right-drag to pan</dd>
          </div>
        </dl>
      </section>

      <section class="viewport-shell">
        <div ref="viewport" class="viewport"></div>
        <div v-if="isDragging" class="drop-overlay">
          <div>
            <p>Drop GLB to load</p>
            <span>Release anywhere in the viewer</span>
          </div>
        </div>
        <div v-else-if="!hasModel" class="empty-state">
          <div>
            <p>No model loaded</p>
            <span>Use the picker or drag a GLB onto the canvas.</span>
          </div>
        </div>
      </section>
    </div>
  `,
  setup() {
    const viewport = ref(null);
    const fileInput = ref(null);
    const status = ref('Ready for a GLB file.');
    const fileLabel = ref('None');
    const isDragging = ref(false);
    const hasModel = ref(false);
    const loading = ref(false);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#10131a');
    scene.fog = new THREE.Fog('#10131a', 20, 80);

    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
    camera.position.set(2.5, 2.2, 4.5);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(0, 0.8, 0);

    const ambientLight = new THREE.AmbientLight(0xffffff, 1.6);
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
    keyLight.position.set(4, 8, 5);
    const fillLight = new THREE.DirectionalLight(0x8fb8ff, 0.7);
    fillLight.position.set(-5, 3, -4);
    const floor = new THREE.GridHelper(20, 20, 0x394254, 0x1c2330);
    floor.position.y = -1.2;
    scene.add(ambientLight, keyLight, fillLight, floor);

    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const gltfExporter = new GLTFExporter();
    const objExporter = new OBJExporter();
    const stlExporter = new STLExporter();

    let activeObject = null;
    let activeUrl = '';
    let animationFrame = 0;
    let resizeObserver = null;

    function disposeMaterial(material) {
      if (Array.isArray(material)) {
        material.forEach(disposeMaterial);
        return;
      }

      if (!material) {
        return;
      }

      for (const value of Object.values(material)) {
        if (value && value.isTexture) {
          value.dispose();
        }
      }

      material.dispose();
    }

    function disposeObject(object) {
      object.traverse((child) => {
        if (child.isMesh) {
          child.geometry?.dispose();
          disposeMaterial(child.material);
        }
      });
    }

    function clearModel() {
      if (activeObject) {
        scene.remove(activeObject);
        disposeObject(activeObject);
        activeObject = null;
      }

      if (activeUrl) {
        URL.revokeObjectURL(activeUrl);
        activeUrl = '';
      }

      hasModel.value = false;
    }

    function fitCamera(object) {
      const bounds = new THREE.Box3().setFromObject(object);
      const size = bounds.getSize(new THREE.Vector3());
      const center = bounds.getCenter(new THREE.Vector3());
      const maxSize = Math.max(size.x, size.y, size.z);
      const distance = maxSize === 0 ? 4 : maxSize / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)));
      const offset = Math.max(distance * 1.4, 2.5);

      controls.target.copy(center);
      camera.position.set(center.x + offset, center.y + offset * 0.75, center.z + offset);
      camera.near = Math.max(maxSize / 100, 0.01);
      camera.far = Math.max(maxSize * 100, 100);
      camera.updateProjectionMatrix();
      controls.update();
    }

    function render() {
      animationFrame = window.requestAnimationFrame(render);
      controls.update();
      renderer.render(scene, camera);
    }

    function resizeRenderer() {
      const element = viewport.value;
      if (!element) {
        return;
      }

      const width = element.clientWidth;
      const height = element.clientHeight;
      if (width === 0 || height === 0) {
        return;
      }

      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    }

    function downloadBlob(blob, filename) {
      const link = document.createElement('a');
      const objectUrl = URL.createObjectURL(blob);
      link.href = objectUrl;
      link.download = filename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
    }

    function sanitizeBaseName(name) {
      return (name || 'model').replace(/\.[^.]+$/, '') || 'model';
    }

    async function exportModel(format) {
      if (!activeObject) {
        return;
      }

      const baseName = sanitizeBaseName(fileLabel.value);

      if (format === 'obj') {
        const result = objExporter.parse(activeObject);
        downloadBlob(new Blob([result], { type: 'text/plain' }), `${baseName}.obj`);
        status.value = 'OBJ exported.';
        return;
      }

      if (format === 'stl') {
        const result = stlExporter.parse(activeObject);
        downloadBlob(new Blob([result], { type: 'model/stl' }), `${baseName}.stl`);
        status.value = 'STL exported.';
        return;
      }

      const result = await new Promise((resolve, reject) => {
        gltfExporter.parse(
          activeObject,
          resolve,
          reject,
          {
            binary: true,
            trs: false,
            onlyVisible: true,
            forceIndices: true,
            maxTextureSize: Infinity,
          }
        );
      });

      downloadBlob(new Blob([result], { type: 'model/gltf-binary' }), `${baseName}.glb`);
      status.value = 'GLB saved.';
    }

    async function loadFile(file) {
      if (!file) {
        return;
      }

      const isGlb = file.name.toLowerCase().endsWith('.glb') || file.type === 'model/gltf-binary';
      if (!isGlb) {
        status.value = 'Please choose a .glb file.';
        return;
      }

      clearModel();
      loading.value = true;
      fileLabel.value = file.name;
      status.value = 'Loading model...';

      const url = URL.createObjectURL(file);
      activeUrl = url;

      try {
        const gltf = await loader.loadAsync(url);
        activeObject = gltf.scene || gltf.scenes?.[0];

        if (!activeObject) {
          throw new Error('The GLB file did not contain a scene.');
        }

        scene.add(activeObject);
        fitCamera(activeObject);
        hasModel.value = true;
        status.value = 'Model loaded.';
      } catch (error) {
        console.error(error);
        status.value = 'Unable to load that GLB.';
        fileLabel.value = 'None';
        clearModel();
      } finally {
        if (activeUrl === url) {
          URL.revokeObjectURL(url);
          activeUrl = '';
        }
        loading.value = false;
      }
    }

    function openPicker() {
      fileInput.value?.click();
    }

    function onFileChange(event) {
      const [file] = event.target.files || [];
      loadFile(file);
      event.target.value = '';
    }

    function onDragEnter(event) {
      if (event.dataTransfer?.types?.includes('Files')) {
        isDragging.value = true;
      }
    }

    function onDragOver(event) {
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = 'copy';
      }
      if (event.dataTransfer?.types?.includes('Files')) {
        isDragging.value = true;
      }
    }

    function onDragLeave(event) {
      if (event.currentTarget === event.target) {
        isDragging.value = false;
      }
    }

    function onDrop(event) {
      isDragging.value = false;
      const [file] = event.dataTransfer?.files || [];
      loadFile(file);
    }

    onMounted(() => {
      if (viewport.value) {
        viewport.value.appendChild(renderer.domElement);
      }

      resizeRenderer();
      render();

      resizeObserver = new ResizeObserver(() => {
        resizeRenderer();
      });

      if (viewport.value) {
        resizeObserver.observe(viewport.value);
      }

      window.addEventListener('resize', resizeRenderer);
    });

    onBeforeUnmount(() => {
      window.cancelAnimationFrame(animationFrame);
      window.removeEventListener('resize', resizeRenderer);
      resizeObserver?.disconnect();
      controls.dispose();
      renderer.dispose();
      clearModel();
    });

    return {
      viewport,
      fileInput,
      status,
      fileLabel,
      isDragging,
      hasModel,
      openPicker,
      onFileChange,
      onDragEnter,
      onDragOver,
      onDragLeave,
      onDrop,
      exportModel,
    };
  },
});

app.mount('#app');
