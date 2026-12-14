import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  AlertTriangle,
  Box,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Compass,
  Copy,
  Crosshair,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  Focus,
  GitBranch,
  ImagePlus,
  Layers,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  RotateCcw,
  Save,
  Scissors,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  createDnmModelInstance,
  createDnmModelInstanceFromText,
  DnmModelInstance,
  DnmModelStats,
  DnmPartInfo,
  DnmPoseOverrideMode,
  parseDnmText,
} from '../graphics/loaders/DnmLoader';
import {
  getAvailableDnmModelOptions,
  getDefaultDecalSetForProfile,
  getDnmUrlForPreset,
  getModelCreditLabel,
  refreshAvailableDnmModels,
  subscribeDnmAvailability,
} from '../graphics/loaders/modelCatalog';
import { FighterJetMesh } from '../graphics/models/FighterJetMesh';
import {
  createDefaultDecalPlacement,
  DecalPlacementConfig,
  getDefaultNoseArtForProfile,
  getDefaultSchemeForProfile,
  LIVERY_SCHEMES,
  LiverySchemeId,
  NOSE_ART_VARIATIONS,
  NoseArtId,
  preloadAllLiveryTextures,
} from '../graphics/models/LiveryDecalEngine';
import { DecalPlacementPanel } from './DecalPlacementPanel';
import {
  cutoutImageToDecalCanvas,
  loadImageElement,
} from '../graphics/models/DecalCutoutEngine';
import {
  buildHeroineDecalPrompt,
  DECAL_SLOTS,
  DecalSetDefinition,
  DecalSlot,
  getAvailableDecalSets,
  parseDecalFilename,
  refreshAvailableDecalSets,
  registerLocalDecalSlot,
  removeLocalDecalSlot,
  saveDecalToProjectDisk,
  subscribeDecalSets,
} from '../graphics/models/DecalSetEngine';
import {
  COCKPIT_ELEMENT_META,
  CockpitElementId,
  CockpitElementTransform,
  CockpitElementTuning,
  createDefaultCockpitTuning,
} from '../graphics/models/SdfPilotShader';
import { ProceduralProfileId, Team } from '../simulation/types';

interface ModelViewerModalProps {
  initialModelId?: string;
  onClose: () => void;
}

type ViewerSource = 'builtin' | 'dnm';

interface BuiltinProfileOption {
  id: ProceduralProfileId;
  label: string;
  role: string;
}

const BUILTIN_PROFILES: BuiltinProfileOption[] = [
  { id: 'j20', label: 'J-20 Dragon', role: 'Canard-Delta · DSI Intakes · V-Tails' },
  { id: 'su57', label: 'Su-57 Felon', role: 'LEVCONs · Wide Tunnel · Twin Nacelles' },
  { id: 'berkut', label: 'Su-47 Berkut', role: 'Forward-Swept Wings · Canards' },
  { id: 'euro', label: 'Eurofighter', role: 'Cropped Delta · Chin Intake · Single Tail' },
  { id: 'raptor', label: 'F-22 Raptor', role: 'Diamond-Delta · 2D TVC Nozzles' },
  { id: 'tomcat', label: 'F-14 Tomcat', role: 'Pancake Twin-Tail · Swept Gloves' },
];

function resolveInitialBuiltinProfile(initialModelId?: string): ProceduralProfileId {
  if (initialModelId?.startsWith('proc-')) {
    const candidate = initialModelId.slice(5) as ProceduralProfileId;
    if (BUILTIN_PROFILES.some((p) => p.id === candidate)) {
      return candidate;
    }
  }
  return 'j20';
}

interface CustomDnmModel {
  id: string;
  fileName: string;
  label: string;
  text: string;
  sizeBytes: number;
  revision: number;
}

const POSE_OPTIONS: { id: DnmPoseOverrideMode; label: string; hint: string }[] = [
  { id: 'flight', label: 'Flight', hint: 'Exact in-game flight pose' },
  { id: 'raw-pos', label: 'Raw POS', hint: 'Base POS only (ignores STA)' },
  { id: 'sta-0', label: 'STA 0', hint: 'Force state 0 on all parts' },
  { id: 'sta-1', label: 'STA 1', hint: 'Force state 1 on all parts' },
  { id: 'sta-2', label: 'STA 2', hint: 'Force state 2 on all parts' },
];

type CameraPreset = 'iso' | 'front' | 'back' | 'side' | 'top' | 'bottom' | 'cockpit';

function detectSoftwareWebGL(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

const DNM_INT_TO_DEG = 180 / 32768;

function fmtVec3(v: [number, number, number]): string {
  return `${v[0].toFixed(2)}, ${v[1].toFixed(2)}, ${v[2].toFixed(2)}`;
}

function fmtDeg3(v: [number, number, number]): string {
  return `${v[0].toFixed(1)}°, ${v[1].toFixed(1)}°, ${v[2].toFixed(1)}°`;
}

function hpbToDeg3(h: number, p: number, b: number): [number, number, number] {
  return [h * DNM_INT_TO_DEG, p * DNM_INT_TO_DEG, b * DNM_INT_TO_DEG];
}

export const ModelViewerModal: React.FC<ModelViewerModalProps> = ({
  initialModelId,
  onClose,
}) => {
  const [dnmRevision, setDnmRevision] = useState<number>(0);

  useEffect(() => {
    const unsub = subscribeDnmAvailability(() => setDnmRevision((r) => r + 1));
    void refreshAvailableDnmModels();
    return unsub;
  }, []);

  const availableBuiltinOptions = useMemo(() => {
    void dnmRevision;
    return getAvailableDnmModelOptions();
  }, [dnmRevision]);

  const resolvedInitialId = useMemo(() => {
    if (
      initialModelId &&
      availableBuiltinOptions.some((m) => m.id === initialModelId)
    ) {
      return initialModelId;
    }
    return availableBuiltinOptions[0]?.id ?? '';
  }, [initialModelId, availableBuiltinOptions]);

  const [viewerSource, setViewerSource] = useState<ViewerSource>('builtin');
  const [builtinProfile, setBuiltinProfile] = useState<ProceduralProfileId>(() =>
    resolveInitialBuiltinProfile(initialModelId)
  );
  const [builtinTeam, setBuiltinTeam] = useState<Team>('orange');
  const [builtinScheme, setBuiltinScheme] = useState<LiverySchemeId | 'default'>('default');
  const [builtinNoseArt, setBuiltinNoseArt] = useState<NoseArtId | 'default'>('default');
  const [decalSets, setDecalSets] = useState<DecalSetDefinition[]>(() => getAvailableDecalSets());
  const [builtinDecalSet, setBuiltinDecalSet] = useState<string>('default');
  const [tailInvertLeft, setTailInvertLeft] = useState<boolean>(true);
  const [decalPlacement, setDecalPlacement] = useState<DecalPlacementConfig>(() =>
    createDefaultDecalPlacement()
  );
  const [studioOpen, setStudioOpen] = useState<boolean>(false);
  const [studioSetName, setStudioSetName] = useState<string>('');
  const [studioSlot, setStudioSlot] = useState<DecalSlot>('upper');
  const [studioLoadKey, setStudioLoadKey] = useState<string>('');
  const [studioSourceUrl, setStudioSourceUrl] = useState<string | null>(null);
  const [studioCutoutDataUrl, setStudioCutoutDataUrl] = useState<string | null>(null);
  const [cutoutAutoBg, setCutoutAutoBg] = useState<boolean>(true);
  const [cutoutTolerance, setCutoutTolerance] = useState<number>(46);
  const [cutoutAutoCrop, setCutoutAutoCrop] = useState<boolean>(true);
  const [cutoutOutline, setCutoutOutline] = useState<'none' | 'white' | 'dark'>('none');
  const [studioSavingDisk, setStudioSavingDisk] = useState<boolean>(false);
  const [copiedPrompt, setCopiedPrompt] = useState<boolean>(false);
  const [studioStatus, setStudioStatus] = useState<{
    type: 'ok' | 'err' | 'info';
    text: string;
  } | null>(null);

  const [showCanopyShell, setShowCanopyShell] = useState<boolean>(true);
  const [showSdfPilot, setShowSdfPilot] = useState<boolean>(true);
  const [showPlumes, setShowPlumes] = useState<boolean>(true);
  const [cockpitTuning, setCockpitTuning] = useState<CockpitElementTuning>(() =>
    createDefaultCockpitTuning()
  );
  const [selectedCockpitElem, setSelectedCockpitElem] = useState<CockpitElementId>('pilot');
  const [copiedCockpitTuning, setCopiedCockpitTuning] = useState<boolean>(false);
  const [builtinStats, setBuiltinStats] = useState<
    ReturnType<FighterJetMesh['getProceduralStats']> | null
  >(null);

  const [modelId, setModelId] = useState<string>(resolvedInitialId);
  const [customModels, setCustomModels] = useState<CustomDnmModel[]>([]);
  const [modelStats, setModelStats] = useState<DnmModelStats | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const [dropFeedback, setDropFeedback] = useState<{
    type: 'error' | 'info';
    message: string;
  } | null>(null);
  const [poseMode, setPoseMode] = useState<DnmPoseOverrideMode>('flight');
  const [wireframe, setWireframe] = useState<boolean>(false);
  const [showAxes, setShowAxes] = useState<boolean>(true);
  const [showHiddenParts, setShowHiddenParts] = useState<boolean>(false);
  const [showEmptyFrames, setShowEmptyFrames] = useState<boolean>(true);
  const [collapsedNodes, setCollapsedNodes] = useState<Set<number>>(() => new Set());
  const [isolatedNodeIndex, setIsolatedNodeIndex] = useState<number | null>(null);
  const [selectedNodeIndex, setSelectedNodeIndex] = useState<number | null>(null);
  const [hoveredPart, setHoveredPart] = useState<{
    index: number;
    name: string;
    fil: string;
  } | null>(null);
  const [parts, setParts] = useState<DnmPartInfo[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [copiedReport, setCopiedReport] = useState<boolean>(false);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true);
  const [testDropOpen, setTestDropOpen] = useState<boolean>(false);
  const partRowRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const decalFileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef<number>(0);

  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<DnmModelInstance | null>(null);
  const builtinJetRef = useRef<FighterJetMesh | null>(null);
  const requestRenderRef = useRef<() => void>(() => {});
  const sceneObjectsRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    modelHolder: THREE.Group;
    axesGroup: THREE.Group;
    selectionOverlayGroup: THREE.Group;
    hoverOverlayGroup: THREE.Group;
    selectFillMat: THREE.MeshBasicMaterial;
    selectWireMat: THREE.MeshBasicMaterial;
    hoverWireMat: THREE.MeshBasicMaterial;
    boxHelper: THREE.Box3Helper;
  } | null>(null);

  // Latest UI state mirrored in refs for stable event handlers
  const poseModeRef = useRef<DnmPoseOverrideMode>(poseMode);
  const showHiddenRef = useRef<boolean>(showHiddenParts);
  const isolatedRef = useRef<number | null>(isolatedNodeIndex);
  const wireframeRef = useRef<boolean>(wireframe);
  const selectedRef = useRef<number | null>(selectedNodeIndex);
  const cockpitTuningRef = useRef<CockpitElementTuning>(cockpitTuning);
  const resolvedNoseArtRef = useRef<NoseArtId>('shark');
  const resolvedDecalSetRef = useRef<string | null>(null);
  const tailInvertLeftRef = useRef<boolean>(tailInvertLeft);
  const decalPlacementRef = useRef<DecalPlacementConfig>(decalPlacement);

  poseModeRef.current = poseMode;
  showHiddenRef.current = showHiddenParts;
  isolatedRef.current = isolatedNodeIndex;
  wireframeRef.current = wireframe;
  selectedRef.current = selectedNodeIndex;
  cockpitTuningRef.current = cockpitTuning;
  tailInvertLeftRef.current = tailInvertLeft;
  decalPlacementRef.current = decalPlacement;

  useEffect(() => {
    const syncSets = () => {
      const nextSets = getAvailableDecalSets();
      setDecalSets(nextSets);
      if (nextSets.length > 0) {
        const firstPrefix = nextSets[0].name.replace(/[^a-zA-Z0-9_-]+/g, '');
        if (firstPrefix) {
          setStudioSetName((prev) => (prev ? prev : firstPrefix));
        }
      }
      if (builtinJetRef.current) {
        builtinJetRef.current.refreshDecalUniforms();
        requestRenderRef.current();
      }
    };
    const unsub = subscribeDecalSets(syncSets);
    void refreshAvailableDecalSets().then(syncSets);
    return unsub;
  }, []);

  useEffect(() => {
    if (!modelId && availableBuiltinOptions.length > 0) {
      setModelId(resolvedInitialId);
    }
  }, [modelId, availableBuiltinOptions.length, resolvedInitialId]);

  const allModelIds = useMemo(
    () => [
      ...customModels.map((m) => m.id),
      ...availableBuiltinOptions.map((m) => m.id),
    ],
    [customModels, availableBuiltinOptions]
  );

  const activeCustomModel = useMemo(
    () => customModels.find((m) => m.id === modelId) ?? null,
    [customModels, modelId]
  );

  const currentModelIndex = useMemo(
    () => (allModelIds.length > 0 ? Math.max(0, allModelIds.indexOf(modelId)) : 0),
    [allModelIds, modelId]
  );

  const currentBuiltinMeta = useMemo(
    () => availableBuiltinOptions.find((m) => m.id === modelId) ?? null,
    [availableBuiltinOptions, modelId]
  );

  const currentBuiltinIndex = useMemo(
    () => Math.max(0, BUILTIN_PROFILES.findIndex((p) => p.id === builtinProfile)),
    [builtinProfile]
  );

  const currentBuiltinProfileMeta = useMemo(
    () => BUILTIN_PROFILES.find((p) => p.id === builtinProfile) ?? BUILTIN_PROFILES[0],
    [builtinProfile]
  );

  const resolvedBuiltinScheme = useMemo(
    () =>
      builtinScheme === 'default'
        ? getDefaultSchemeForProfile(builtinProfile)
        : builtinScheme,
    [builtinProfile, builtinScheme]
  );

  const resolvedBuiltinNoseArt = useMemo(
    () =>
      builtinNoseArt === 'default'
        ? getDefaultNoseArtForProfile(builtinProfile)
        : builtinNoseArt,
    [builtinProfile, builtinNoseArt]
  );
  resolvedNoseArtRef.current = resolvedBuiltinNoseArt;

  const resolvedBuiltinDecalSet = useMemo(() => {
    if (builtinDecalSet === 'default') {
      return getDefaultDecalSetForProfile(builtinProfile) ?? 'classic';
    }
    return builtinDecalSet;
  }, [builtinProfile, builtinDecalSet, decalSets]);
  resolvedDecalSetRef.current = resolvedBuiltinDecalSet;

  // Re-run client cutout preview whenever source image or cutout settings change
  useEffect(() => {
    if (!studioSourceUrl) {
      setStudioCutoutDataUrl(null);
      return;
    }
    let cancelled = false;
    void loadImageElement(studioSourceUrl)
      .then((img) => {
        if (cancelled) return;
        const canvas = cutoutImageToDecalCanvas(img, {
          removeBackground: cutoutAutoBg,
          tolerance: cutoutTolerance,
          feather: 22,
          autoCrop: cutoutAutoCrop,
          outlineMode: cutoutOutline,
          maxDimension: 1024,
        });
        if (!canvas || cancelled) return;
        const webpUrl = canvas.toDataURL('image/webp', 0.92);
        setStudioCutoutDataUrl(
          webpUrl.startsWith('data:image/webp') ? webpUrl : canvas.toDataURL('image/png')
        );
      })
      .catch(() => {
        if (!cancelled) {
          setStudioStatus({ type: 'err', text: 'Could not decode image file.' });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [studioSourceUrl, cutoutAutoBg, cutoutTolerance, cutoutAutoCrop, cutoutOutline]);

  const currentModelFileLabel =
    viewerSource === 'builtin'
      ? `${builtinProfile} · ${builtinTeam.toUpperCase()} · ${resolvedBuiltinScheme} · ${resolvedBuiltinDecalSet}`
      : activeCustomModel
        ? activeCustomModel.fileName
        : modelId
          ? getDnmUrlForPreset(modelId).replace(/^\/dnm\//, '').split('#')[0]
          : 'None';

  const currentModelDisplayLabel =
    viewerSource === 'builtin'
      ? currentBuiltinProfileMeta.label
      : activeCustomModel
        ? `${activeCustomModel.label} (Local)`
        : currentBuiltinMeta?.label ?? (modelId || 'No .dnm files');

  const selectedPart = useMemo(
    () => (selectedNodeIndex !== null ? parts.find((p) => p.index === selectedNodeIndex) ?? null : null),
    [parts, selectedNodeIndex]
  );

  // Rebuild highlight overlays whenever selection, hover, or pose changes
  const syncSelectionOverlays = useCallback(
    (selIdx: number | null, hovIdx: number | null) => {
      const ctx = sceneObjectsRef.current;
      const inst = instanceRef.current;
      if (!ctx || !inst) return;

      const clearGroup = (g: THREE.Group) => {
        while (g.children.length > 0) {
          g.remove(g.children[0]);
        }
      };

      clearGroup(ctx.selectionOverlayGroup);
      clearGroup(ctx.hoverOverlayGroup);
      ctx.boxHelper.visible = false;

      inst.root.updateMatrixWorld(true);

      const addOverlayForNode = (
        nodeIndex: number,
        targetGroup: THREE.Group,
        includeFill: boolean
      ) => {
        let meshes = inst.getPartMeshes(nodeIndex);
        // When selecting an empty LIN / container frame, highlight all visible descendant meshes
        if (meshes.length === 0 && includeFill) {
          meshes = inst.getSubtreeMeshes(nodeIndex, true);
        }
        if (meshes.length === 0) return;

        const bounds = new THREE.Box3();
        const meshBox = new THREE.Box3();

        for (let i = 0; i < meshes.length; i++) {
          const src = meshes[i];
          if (includeFill) {
            const fillMesh = new THREE.Mesh(src.geometry, ctx.selectFillMat);
            fillMesh.matrixAutoUpdate = false;
            fillMesh.matrix.copy(src.matrixWorld);
            fillMesh.renderOrder = 20;
            targetGroup.add(fillMesh);

            const wireMesh = new THREE.Mesh(src.geometry, ctx.selectWireMat);
            wireMesh.matrixAutoUpdate = false;
            wireMesh.matrix.copy(src.matrixWorld);
            wireMesh.renderOrder = 21;
            targetGroup.add(wireMesh);

            meshBox.setFromObject(src);
            bounds.union(meshBox);
          } else {
            const wireMesh = new THREE.Mesh(src.geometry, ctx.hoverWireMat);
            wireMesh.matrixAutoUpdate = false;
            wireMesh.matrix.copy(src.matrixWorld);
            wireMesh.renderOrder = 19;
            targetGroup.add(wireMesh);
          }
        }

        if (includeFill && !bounds.isEmpty()) {
          ctx.boxHelper.box.copy(bounds);
          ctx.boxHelper.visible = true;
          ctx.boxHelper.updateMatrixWorld(true);
        }
      };

      if (selIdx !== null) {
        addOverlayForNode(selIdx, ctx.selectionOverlayGroup, true);
      }
      if (hovIdx !== null && hovIdx !== selIdx) {
        addOverlayForNode(hovIdx, ctx.hoverOverlayGroup, false);
      }

      requestRenderRef.current();
    },
    []
  );

  // Set camera to a preset framing around the model
  const applyCameraPreset = useCallback((preset: CameraPreset) => {
    const ctx = sceneObjectsRef.current;
    if (!ctx) return;

    if (preset === 'cockpit') {
      const target = new THREE.Vector3(0, 0.24, 0.92);
      if (builtinJetRef.current) {
        builtinJetRef.current.getCockpitInspectCenter(target);
      } else if (instanceRef.current) {
        target.copy(instanceRef.current.cockpitCameraOffset);
      }
      ctx.controls.target.copy(target);
      ctx.camera.position.set(target.x + 0.62, target.y + 0.34, target.z + 0.72);
      ctx.controls.update();
      requestRenderRef.current();
      return;
    }

    const dist = 7.2;
    ctx.controls.target.set(0, 0, 0);
    switch (preset) {
      case 'iso':
        ctx.camera.position.set(dist * 0.72, dist * 0.42, dist * 0.78);
        break;
      case 'front':
        ctx.camera.position.set(0, 0.35, dist);
        break;
      case 'back':
        ctx.camera.position.set(0, 0.45, -dist);
        break;
      case 'side':
        ctx.camera.position.set(dist, 0.35, 0);
        break;
      case 'top':
        ctx.camera.position.set(0, dist * 1.1, 0.01);
        break;
      case 'bottom':
        ctx.camera.position.set(0, -dist * 1.1, 0.01);
        break;
    }
    ctx.controls.update();
    requestRenderRef.current();
  }, []);

  // Focus camera tightly on the currently selected part
  const focusSelectedPart = useCallback(() => {
    const ctx = sceneObjectsRef.current;
    const inst = instanceRef.current;
    if (!ctx || !inst || selectedRef.current === null) return;

    let meshes = inst.getPartMeshes(selectedRef.current);
    if (meshes.length === 0) {
      meshes = inst.getSubtreeMeshes(selectedRef.current, true);
    }
    if (meshes.length === 0) {
      meshes = inst.getSubtreeMeshes(selectedRef.current, false);
    }
    if (meshes.length === 0) return;

    const bounds = new THREE.Box3();
    const box = new THREE.Box3();
    for (const m of meshes) {
      box.setFromObject(m);
      bounds.union(box);
    }
    if (bounds.isEmpty()) return;

    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    bounds.getCenter(center);
    bounds.getSize(size);
    const radius = Math.max(size.length() * 0.5, 0.4);

    const viewDir = ctx.camera.position
      .clone()
      .sub(ctx.controls.target)
      .normalize();
    if (viewDir.lengthSq() < 0.01) viewDir.set(0.7, 0.4, 0.7).normalize();

    ctx.controls.target.copy(center);
    ctx.camera.position.copy(center).addScaledVector(viewDir, Math.max(radius * 2.8, 1.8));
    ctx.controls.update();
    requestRenderRef.current();
  }, []);

  // Initialize Three.js Studio Scene once
  useEffect(() => {
    const container = canvasHostRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1018);

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    const camera = new THREE.PerspectiveCamera(45, width / height, 0.05, 200);
    camera.position.set(5.2, 3.0, 5.6);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    container.appendChild(renderer.domElement);

    // Studio environment reflection
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmrem.dispose();

    // Balanced 3-point studio lighting
    const hemiLight = new THREE.HemisphereLight(0xcbe0ff, 0x263244, 1.15);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff4e2, 2.0);
    keyLight.position.set(8, 12, 10);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x7cc4ff, 0.85);
    rimLight.position.set(-9, 5, -10);
    scene.add(rimLight);

    // Reference ground grid & axes (+Z is nose forward)
    const axesGroup = new THREE.Group();
    const gridHelper = new THREE.GridHelper(14, 28, 0x334155, 0x1e293b);
    gridHelper.position.y = -2.2;
    axesGroup.add(gridHelper);

    const axesHelper = new THREE.AxesHelper(3.6);
    axesGroup.add(axesHelper);
    scene.add(axesGroup);

    const modelHolder = new THREE.Group();
    scene.add(modelHolder);

    const selectionOverlayGroup = new THREE.Group();
    scene.add(selectionOverlayGroup);

    const hoverOverlayGroup = new THREE.Group();
    scene.add(hoverOverlayGroup);

    const selectFillMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      depthTest: true,
    });

    const selectWireMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      wireframe: true,
      depthTest: false,
      transparent: true,
      opacity: 0.95,
    });

    const hoverWireMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      wireframe: true,
      transparent: true,
      opacity: 0.65,
      depthTest: true,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    const boxHelper = new THREE.Box3Helper(new THREE.Box3(), new THREE.Color(0xfacc15));
    boxHelper.visible = false;
    scene.add(boxHelper);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.minDistance = 0.35;
    controls.maxDistance = 36;
    controls.target.set(0, 0, 0);

    sceneObjectsRef.current = {
      scene,
      camera,
      controls,
      modelHolder,
      axesGroup,
      selectionOverlayGroup,
      hoverOverlayGroup,
      selectFillMat,
      selectWireMat,
      hoverWireMat,
      boxHelper,
    };

    // Coalesced on-demand renderer (software-WebGL safe)
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const requestRender = () => {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = window.requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        const damped = controls.update();
        renderer.render(scene, camera);
        const done = () => {
          renderBusy = false;
          if (!disposed && (renderDirty || (controls.enableDamping && damped))) {
            requestRender();
          }
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };
    requestRenderRef.current = requestRender;

    controls.addEventListener('change', requestRender);

    // Raycasting for hover + click part selection
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let downX = 0;
    let downY = 0;
    let lastHoverRaycast = 0;
    let currentHoveredIdx: number | null = null;

    const pickNodeAtClientPos = (clientX: number, clientY: number): number | null => {
      const inst = instanceRef.current;
      if (!inst) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;

      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);

      const meshes = inst.getAllMeshes();
      if (meshes.length === 0) return null;
      const hits = raycaster.intersectObjects(meshes, false);
      if (hits.length === 0) return null;

      const idx = hits[0].object.userData.dnmNodeIndex;
      return typeof idx === 'number' ? idx : null;
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      downX = e.clientX;
      downY = e.clientY;
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
      if (dist > 5) return; // User orbited or panned

      const pickedIdx = pickNodeAtClientPos(e.clientX, e.clientY);
      setSelectedNodeIndex(pickedIdx);
      syncSelectionOverlays(pickedIdx, currentHoveredIdx);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.buttons !== 0) return; // Don't raycast while dragging orbit
      const now = performance.now();
      if (now - lastHoverRaycast < 45) return;
      lastHoverRaycast = now;

      const pickedIdx = pickNodeAtClientPos(e.clientX, e.clientY);
      if (pickedIdx === currentHoveredIdx) return;
      currentHoveredIdx = pickedIdx;

      const inst = instanceRef.current;
      if (pickedIdx !== null && inst) {
        const info = inst.getPartInfos().find((p) => p.index === pickedIdx);
        renderer.domElement.style.cursor = 'pointer';
        setHoveredPart(
          info ? { index: info.index, name: info.name, fil: info.fil } : null
        );
      } else {
        renderer.domElement.style.cursor = 'grab';
        setHoveredPart(null);
      }
      syncSelectionOverlays(selectedRef.current, currentHoveredIdx);
    };

    const onPointerLeave = () => {
      if (currentHoveredIdx !== null) {
        currentHoveredIdx = null;
        setHoveredPart(null);
        renderer.domElement.style.cursor = 'grab';
        syncSelectionOverlays(selectedRef.current, null);
      }
    };

    renderer.domElement.style.cursor = 'grab';
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);

    // ResizeObserver for crisp resizing when window or sidebar changes size
    const resizeObserver = new ResizeObserver(() => {
      if (!container || disposed) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w <= 0 || h <= 0) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    resizeObserver.observe(container);

    requestRender();

    return () => {
      disposed = true;
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      resizeObserver.disconnect();
      controls.removeEventListener('change', requestRender);
      controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);

      if (instanceRef.current) {
        modelHolder.remove(instanceRef.current.root);
        instanceRef.current.dispose();
        instanceRef.current = null;
      }

      if (builtinJetRef.current) {
        modelHolder.remove(builtinJetRef.current);
        builtinJetRef.current.dispose();
        builtinJetRef.current = null;
      }

      gridHelper.geometry.dispose();
      (gridHelper.material as THREE.Material).dispose();
      axesHelper.geometry.dispose();
      (axesHelper.material as THREE.Material).dispose();
      boxHelper.geometry.dispose();
      (boxHelper.material as THREE.Material).dispose();
      selectFillMat.dispose();
      selectWireMat.dispose();
      hoverWireMat.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      sceneObjectsRef.current = null;
    };
  }, [syncSelectionOverlays]);

  // Load either Built-in procedural airframe or selected .dnm model
  useEffect(() => {
    let cancelled = false;
    const ctx = sceneObjectsRef.current;

    if (viewerSource === 'builtin') {
      // Remove any mounted DNM instance and selection overlays
      if (ctx && instanceRef.current) {
        ctx.modelHolder.remove(instanceRef.current.root);
        instanceRef.current.dispose();
        instanceRef.current = null;
      }
      if (ctx) {
        while (ctx.selectionOverlayGroup.children.length > 0) {
          ctx.selectionOverlayGroup.remove(ctx.selectionOverlayGroup.children[0]);
        }
        while (ctx.hoverOverlayGroup.children.length > 0) {
          ctx.hoverOverlayGroup.remove(ctx.hoverOverlayGroup.children[0]);
        }
        ctx.boxHelper.visible = false;
      }

      setParts([]);
      setModelStats(null);
      setSelectedNodeIndex(null);
      setIsolatedNodeIndex(null);
      setHoveredPart(null);
      setLoadError(null);
      setLoading(false);

      if (!ctx) return;

      if (builtinJetRef.current) {
        ctx.modelHolder.remove(builtinJetRef.current);
        builtinJetRef.current.dispose();
        builtinJetRef.current = null;
      }

      const schemeOverride = builtinScheme === 'default' ? undefined : builtinScheme;
      const jet = new FighterJetMesh(
        builtinTeam,
        undefined,
        builtinProfile,
        schemeOverride,
        resolvedNoseArtRef.current,
        resolvedDecalSetRef.current,
        tailInvertLeftRef.current,
        decalPlacementRef.current
      );
      jet.syncAtmosphereLighting(
        new THREE.Vector3(8, 12, 10).normalize(),
        new THREE.Color(0xfff4e2),
        new THREE.Color(0x0b1018),
        0.00015
      );
      jet.setCanopyShellVisible(showCanopyShell);
      jet.setSdfPilotVisible(showSdfPilot);
      jet.setPlumesVisible(showPlumes);
      jet.setCockpitElementTuning(cockpitTuningRef.current);
      jet.setWireframe(wireframeRef.current);
      jet.updateVisuals(false, 0, 1.2, false);

      builtinJetRef.current = jet;
      ctx.modelHolder.add(jet);
      setBuiltinStats(jet.getProceduralStats());
      requestRenderRef.current();

      // Ensure SVG livery textures have finished decoding and repaint when ready
      void preloadAllLiveryTextures().then(() => {
        if (!cancelled) {
          requestRenderRef.current();
        }
      });

      return () => {
        cancelled = true;
      };
    }

    // Switching to .DNM mode: remove built-in procedural airframe
    if (ctx && builtinJetRef.current) {
      ctx.modelHolder.remove(builtinJetRef.current);
      builtinJetRef.current.dispose();
      builtinJetRef.current = null;
    }
    setBuiltinStats(null);

    if (!activeCustomModel && (!modelId || !availableBuiltinOptions.some((m) => m.id === modelId))) {
      if (ctx && instanceRef.current) {
        ctx.modelHolder.remove(instanceRef.current.root);
        instanceRef.current.dispose();
        instanceRef.current = null;
        requestRenderRef.current();
      }
      setParts([]);
      setModelStats(null);
      setLoadError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError(null);
    setSelectedNodeIndex(null);
    setIsolatedNodeIndex(null);
    setCollapsedNodes(new Set());
    setHoveredPart(null);
    setCopiedReport(false);

    const loadPromise: Promise<DnmModelInstance> = activeCustomModel
      ? Promise.resolve().then(() =>
          createDnmModelInstanceFromText(activeCustomModel.text, 5.4)
        )
      : createDnmModelInstance(getDnmUrlForPreset(modelId), 5.4);

    loadPromise
      .then((instance) => {
        if (cancelled) {
          instance.dispose();
          return;
        }
        const currentCtx = sceneObjectsRef.current;
        if (!currentCtx) {
          instance.dispose();
          return;
        }

        if (instanceRef.current) {
          currentCtx.modelHolder.remove(instanceRef.current.root);
          instanceRef.current.dispose();
        }

        instanceRef.current = instance;
        currentCtx.modelHolder.add(instance.root);

        instance.setWireframe(wireframeRef.current);
        instance.applyInspectionPose(poseModeRef.current, showHiddenRef.current, null);
        setParts(instance.getPartInfos());
        setModelStats(instance.getModelStats());
        setLoading(false);
        syncSelectionOverlays(null, null);
        requestRenderRef.current();
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : 'Failed to load model');
        setParts([]);
        setModelStats(null);
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    viewerSource,
    builtinProfile,
    builtinTeam,
    builtinScheme,
    modelId,
    activeCustomModel?.revision,
    activeCustomModel?.text,
    availableBuiltinOptions,
    syncSelectionOverlays,
  ]);

  // Re-apply visibility / wireframe toggles on Built-in jet without rebuilding geometry
  useEffect(() => {
    if (viewerSource !== 'builtin') return;
    const jet = builtinJetRef.current;
    if (!jet) return;
    jet.setCanopyShellVisible(showCanopyShell);
    jet.setSdfPilotVisible(showSdfPilot);
    jet.setPlumesVisible(showPlumes);
    jet.setWireframe(wireframe);
    setBuiltinStats(jet.getProceduralStats());
    requestRenderRef.current();
  }, [viewerSource, showCanopyShell, showSdfPilot, showPlumes, wireframe]);

  // Live-update SDF cockpit element uniforms without rebuilding airframe geometry
  useEffect(() => {
    if (viewerSource !== 'builtin') return;
    const jet = builtinJetRef.current;
    if (!jet) return;
    jet.setCockpitElementTuning(cockpitTuning);
    requestRenderRef.current();
  }, [viewerSource, cockpitTuning]);

  // Live-update classic nose art, grouped decal set, left-tail inversion & live placement uniforms without rebuilding geometry
  useEffect(() => {
    if (viewerSource !== 'builtin') return;
    const jet = builtinJetRef.current;
    if (!jet) return;
    jet.setNoseArt(resolvedBuiltinNoseArt);
    jet.setDecalSet(resolvedBuiltinDecalSet);
    jet.setTailInvertLeft(tailInvertLeft);
    jet.setDecalPlacement(decalPlacement);
    setBuiltinStats(jet.getProceduralStats());
    requestRenderRef.current();
  }, [viewerSource, resolvedBuiltinNoseArt, resolvedBuiltinDecalSet, tailInvertLeft, decalPlacement]);

  // Re-apply pose / wireframe / visibility flags when toggled in .DNM mode
  useEffect(() => {
    if (viewerSource !== 'dnm') return;
    const inst = instanceRef.current;
    const ctx = sceneObjectsRef.current;
    if (!inst || !ctx) return;

    inst.setWireframe(wireframe);
    inst.applyInspectionPose(poseMode, showHiddenParts, isolatedNodeIndex);
    setParts(inst.getPartInfos());
    setModelStats(inst.getModelStats());
    syncSelectionOverlays(selectedNodeIndex, hoveredPart?.index ?? null);
    requestRenderRef.current();
  }, [
    viewerSource,
    poseMode,
    wireframe,
    showHiddenParts,
    isolatedNodeIndex,
    selectedNodeIndex,
    hoveredPart?.index,
    syncSelectionOverlays,
  ]);

  // Toggle reference axes & grid
  useEffect(() => {
    const ctx = sceneObjectsRef.current;
    if (!ctx) return;
    ctx.axesGroup.visible = showAxes;
    requestRenderRef.current();
  }, [showAxes]);

  const handleStepModel = useCallback(
    (delta: number) => {
      if (viewerSource === 'builtin') {
        const nextIdx =
          (currentBuiltinIndex + delta + BUILTIN_PROFILES.length) %
          BUILTIN_PROFILES.length;
        setBuiltinProfile(BUILTIN_PROFILES[nextIdx].id);
        return;
      }
      if (allModelIds.length === 0) return;
      const nextIdx =
        (currentModelIndex + delta + allModelIds.length) % allModelIds.length;
      setModelId(allModelIds[nextIdx]);
    },
    [viewerSource, currentBuiltinIndex, allModelIds, currentModelIndex]
  );

  // Keyboard navigation inside Model Viewer (Esc closes, ArrowLeft/Right switches models)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement).tagName)) {
        if (e.key === 'Escape') {
          (e.target as HTMLElement).blur();
        }
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleStepModel(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleStepModel(1);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose, handleStepModel]);

  // Load dropped or browsed .dnm / .srf files OR decal images (.png / .webp / .jpg / .svg)
  const handleIncomingDecalImages = useCallback(async (imageFiles: File[]) => {
    if (imageFiles.length === 0) return;

    let autoImportedCount = 0;
    let lastAutoSetId: string | null = null;
    let lastStudioLoad: { url: string; setName: string; slot: DecalSlot } | null = null;

    const readAsDataUrl = (file: File): Promise<string> =>
      new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('read error'));
        reader.readAsDataURL(file);
      });

    for (const file of imageFiles) {
      try {
        const dataUrl = await readAsDataUrl(file);
        const parsed = parseDecalFilename(file.name);
        if (parsed) {
          const img = await loadImageElement(dataUrl);
          const canvas = cutoutImageToDecalCanvas(img, {
            removeBackground: true,
            tolerance: cutoutTolerance,
            feather: 22,
            autoCrop: cutoutAutoCrop,
            outlineMode: cutoutOutline,
            maxDimension: 1024,
          });
          const webpUrl = canvas ? canvas.toDataURL('image/webp', 0.92) : '';
          const processedDataUrl = canvas
            ? webpUrl.startsWith('data:image/webp')
              ? webpUrl
              : canvas.toDataURL('image/png')
            : dataUrl;
          const res = await registerLocalDecalSlot(
            parsed.setName.replace(/\s+/g, ''),
            parsed.slot,
            processedDataUrl
          );
          autoImportedCount++;
          lastAutoSetId = res.setId;
          lastStudioLoad = {
            url: dataUrl,
            setName: parsed.setName.replace(/\s+/g, ''),
            slot: parsed.slot,
          };
        } else {
          lastStudioLoad = {
            url: dataUrl,
            setName: studioSetName,
            slot: studioSlot,
          };
        }
      } catch {
        setStudioStatus({ type: 'err', text: `Failed to read ${file.name}` });
      }
    }

    setViewerSource('builtin');
    setSidebarOpen(true);
    setStudioOpen(true);

    if (lastStudioLoad) {
      setStudioSourceUrl(lastStudioLoad.url);
      setStudioSetName(lastStudioLoad.setName);
      setStudioSlot(lastStudioLoad.slot);
    }

    if (autoImportedCount > 0 && lastAutoSetId) {
      setBuiltinDecalSet(lastAutoSetId);
      setStudioStatus({
        type: 'ok',
        text: `Auto-cut & applied ${autoImportedCount} decal slot(s) into "${lastAutoSetId}"`,
      });
    } else if (lastStudioLoad) {
      setStudioStatus({
        type: 'info',
        text: 'Previewing cutout — pick a Set Name + Slot and click Apply to Jet or Save to public/decal/',
      });
    }
  }, [cutoutTolerance, cutoutAutoCrop, cutoutOutline, studioSetName, studioSlot]);

  const handleIncomingFiles = useCallback(async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const imageFiles = files.filter(
      (f) =>
        f.type.startsWith('image/') ||
        /\.(png|webp|jpg|jpeg|svg|gif)$/i.test(f.name)
    );
    const modelFiles = files.filter((f) => !imageFiles.includes(f));

    if (imageFiles.length > 0) {
      await handleIncomingDecalImages(imageFiles);
    }
    if (modelFiles.length === 0) return;

    const accepted: CustomDnmModel[] = [];
    const rejectedNames: string[] = [];

    for (const file of modelFiles) {
      const lowerName = file.name.toLowerCase();
      const hasKnownExt =
        lowerName.endsWith('.dnm') || lowerName.endsWith('.srf') || lowerName.endsWith('.txt');

      try {
        const text = await file.text();
        const parsed = parseDnmText(text);
        if (parsed.meshes.size === 0 || parsed.frames.size === 0) {
          rejectedNames.push(
            hasKnownExt ? `${file.name} (no DNM/SRF geometry)` : `${file.name} (unsupported)`
          );
          continue;
        }

        const baseName = file.name.replace(/\.(dnm|srf|txt)$/i, '');
        const customId = `local:${file.name}`;
        accepted.push({
          id: customId,
          fileName: file.name,
          label: baseName,
          text,
          sizeBytes: file.size,
          revision: Date.now() + Math.random(),
        });
      } catch {
        rejectedNames.push(`${file.name} (read error)`);
      }
    }

    if (accepted.length > 0) {
      setCustomModels((prev) => {
        const map = new Map(prev.map((m) => [m.id, m]));
        for (const item of accepted) {
          map.set(item.id, item);
        }
        return Array.from(map.values());
      });
      setViewerSource('dnm');
      setModelId(accepted[0].id);
      setSidebarOpen(true);
      setTestDropOpen(true);

      if (rejectedNames.length > 0) {
        setDropFeedback({
          type: 'error',
          message: `Loaded ${accepted.length}, skipped: ${rejectedNames.join(', ')}`,
        });
      } else {
        setDropFeedback({
          type: 'info',
          message:
            accepted.length === 1
              ? `Loaded ${accepted[0].fileName} for inspection`
              : `Loaded ${accepted.length} local models for inspection`,
        });
      }
    } else if (rejectedNames.length > 0) {
      setDropFeedback({
        type: 'error',
        message: `Could not parse: ${rejectedNames.join(', ')}`,
      });
    }
  }, [handleIncomingDecalImages]);

  const handleRemoveCustomModel = (targetId: string) => {
    setCustomModels((prev) => {
      const remaining = prev.filter((m) => m.id !== targetId);
      if (modelId === targetId) {
        setModelId(remaining[0]?.id ?? availableBuiltinOptions[0]?.id ?? '');
      }
      return remaining;
    });
  };

  const handleClearCustomModels = () => {
    setCustomModels([]);
    setDropFeedback(null);
    if (modelId.startsWith('local:')) {
      setModelId(availableBuiltinOptions[0]?.id ?? '');
    }
  };

  const hasDraggedFiles = (e: React.DragEvent) =>
    Array.from(e.dataTransfer.types || []).includes('Files');

  const handleDragEnter = (e: React.DragEvent) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setIsDraggingFile(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingFile(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDraggingFile(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleIncomingFiles(e.dataTransfer.files);
    }
  };

  const handleTogglePartVisible = (part: DnmPartInfo) => {
    const inst = instanceRef.current;
    if (!inst) return;
    const isContainerOnly = !part.hasGeometry && part.childCount > 0;
    const currentlyVisible = isContainerOnly
      ? inst.getSubtreeMeshes(part.index, true).length > 0
      : part.visible;
    const nextVisible = !currentlyVisible;
    inst.setPartVisibilityOverride(part.index, nextVisible, isContainerOnly);
    if (isolatedNodeIndex === part.index && !nextVisible) {
      setIsolatedNodeIndex(null);
    }
    inst.applyInspectionPose(poseMode, showHiddenParts, isolatedNodeIndex);
    setParts(inst.getPartInfos());
    syncSelectionOverlays(selectedNodeIndex, hoveredPart?.index ?? null);
  };

  const handleResetVisibility = () => {
    const inst = instanceRef.current;
    if (!inst) return;
    inst.clearVisibilityOverrides();
    setIsolatedNodeIndex(null);
    setShowHiddenParts(false);
    inst.applyInspectionPose(poseMode, false, null);
    setParts(inst.getPartInfos());
    syncSelectionOverlays(selectedNodeIndex, hoveredPart?.index ?? null);
  };

  // Build ancestor chain (root -> ... -> selectedPart) for breadcrumb & bug reports
  const selectedAncestors = useMemo(() => {
    if (!selectedPart) return [];
    const byIndex = new Map<number, DnmPartInfo>();
    for (const p of parts) byIndex.set(p.index, p);
    const chain: DnmPartInfo[] = [];
    let cur: DnmPartInfo | undefined = selectedPart;
    const guard = new Set<number>();
    while (cur && !guard.has(cur.index)) {
      guard.add(cur.index);
      chain.unshift(cur);
      cur = cur.parentIndex !== null ? byIndex.get(cur.parentIndex) : undefined;
    }
    return chain;
  }, [parts, selectedPart]);

  // Direct children of the selected node for quick downward traversal
  const selectedChildren = useMemo(
    () => (selectedPart ? parts.filter((p) => p.parentIndex === selectedPart.index) : []),
    [parts, selectedPart]
  );

  // Effective visibility for the selected node (uses subtree meshes when selecting a LIN pivot)
  const selectedIsEffectivelyVisible = useMemo(() => {
    if (!selectedPart) return false;
    if (selectedPart.hasGeometry || selectedPart.childCount === 0) return selectedPart.visible;
    const inst = instanceRef.current;
    if (!inst) return selectedPart.visible;
    return inst.getSubtreeMeshes(selectedPart.index, true).length > 0;
  }, [selectedPart, parts]);

  // Auto-expand collapsed ancestors and scroll the selected row into view when selected
  useEffect(() => {
    if (selectedNodeIndex === null || selectedAncestors.length === 0) return;
    setCollapsedNodes((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const anc of selectedAncestors) {
        if (next.has(anc.index)) {
          next.delete(anc.index);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    const row = partRowRefs.current.get(selectedNodeIndex);
    if (row) {
      row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [selectedNodeIndex, selectedAncestors]);

  const handleCopyBugReport = () => {
    if (!selectedPart) return;
    const hierarchyPath = selectedAncestors
      .map((a) => `${a.name}${a.nodeType === 'LIN' ? '(LIN)' : ''}`)
      .join(' > ');
    const activeStaLabel =
      selectedPart.activeStateIndex !== null
        ? `STA ${selectedPart.activeStateIndex}`
        : 'raw-pos';
    const posDeg = hpbToDeg3(selectedPart.pos.h, selectedPart.pos.p, selectedPart.pos.b);
    const activeSta = selectedPart.activeState;
    const activeStaLine = activeSta
      ? `Active STA[${selectedPart.activeStateIndex}]: pos(${activeSta.x.toFixed(2)}, ${activeSta.y.toFixed(2)}, ${activeSta.z.toFixed(2)}) hpb(${activeSta.h}, ${activeSta.p}, ${activeSta.b}) [${fmtDeg3(hpbToDeg3(activeSta.h, activeSta.p, activeSta.b))}] d:${activeSta.disp ? 1 : 0}`
      : 'Active STA: none (base POS only)';

    const report = [
      [
        `Model: ${currentModelFileLabel} (${currentModelDisplayLabel})`,
        `Part: "${selectedPart.name}" (${selectedPart.nodeType})`,
        `FIL: ${selectedPart.fil || '(none)'}`,
        `Path: ${hierarchyPath}`,
        `CLA: ${selectedPart.cla}`,
        `States: ${selectedPart.stateCount}`,
        `Pose: ${poseMode} (${activeStaLabel})`,
        `Visible: ${selectedPart.visible}`,
        `Faces: ${selectedPart.faceCount}`,
      ].join(' | '),
      `POS: pos(${selectedPart.pos.x.toFixed(2)}, ${selectedPart.pos.y.toFixed(2)}, ${selectedPart.pos.z.toFixed(2)}) hpb(${selectedPart.pos.h}, ${selectedPart.pos.p}, ${selectedPart.pos.b}) [${fmtDeg3(posDeg)}] d:${selectedPart.pos.disp ? 1 : 0} | CNT: (${fmtVec3(selectedPart.cnt)})`,
      activeStaLine,
      `Live Local: pos(${fmtVec3(selectedPart.localPos)}) rot(${fmtDeg3(selectedPart.localRotDeg)}) | Live Model: pos(${fmtVec3(selectedPart.modelPos)}) rot(${fmtDeg3(selectedPart.modelRotDeg)})`,
    ].join('\n');

    navigator.clipboard.writeText(report).then(() => {
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 2200);
    });
  };

  const isElemModified = useCallback((t: CockpitElementTransform) => {
    return (
      Math.abs(t.pos[0]) > 1e-4 ||
      Math.abs(t.pos[1]) > 1e-4 ||
      Math.abs(t.pos[2]) > 1e-4 ||
      Math.abs(t.rotDeg[0]) > 0.05 ||
      Math.abs(t.rotDeg[1]) > 0.05 ||
      Math.abs(t.rotDeg[2]) > 0.05 ||
      Math.abs(t.scale - 1) > 1e-3
    );
  }, []);

  const updateCockpitAxis = (
    elem: CockpitElementId,
    kind: 'pos' | 'rotDeg',
    axisIdx: 0 | 1 | 2,
    value: number
  ) => {
    setCockpitTuning((prev) => {
      const nextVec: [number, number, number] = [...prev[elem][kind]];
      nextVec[axisIdx] = value;
      return {
        ...prev,
        [elem]: {
          ...prev[elem],
          [kind]: nextVec,
        },
      };
    });
  };

  const updateCockpitScale = (elem: CockpitElementId, value: number) => {
    setCockpitTuning((prev) => ({
      ...prev,
      [elem]: {
        ...prev[elem],
        scale: value,
      },
    }));
  };

  const handleResetCockpitElem = (elem: CockpitElementId) => {
    const def = createDefaultCockpitTuning()[elem];
    setCockpitTuning((prev) => ({
      ...prev,
      [elem]: def,
    }));
  };

  const handleResetAllCockpit = () => {
    setCockpitTuning(createDefaultCockpitTuning());
  };

  const handleCopyCockpitTuning = () => {
    const roundPos = (v: number) => Number(v.toFixed(4));
    const roundRot = (v: number) => Number(v.toFixed(1));
    const formatted: Record<string, CockpitElementTransform> = {};
    for (const meta of COCKPIT_ELEMENT_META) {
      const t = cockpitTuning[meta.id];
      formatted[meta.id] = {
        pos: [roundPos(t.pos[0]), roundPos(t.pos[1]), roundPos(t.pos[2])],
        rotDeg: [roundRot(t.rotDeg[0]), roundRot(t.rotDeg[1]), roundRot(t.rotDeg[2])],
        scale: Number(t.scale.toFixed(3)),
      };
    }
    const payload = JSON.stringify(
      {
        profile: builtinProfile,
        cockpitTuning: formatted,
      },
      null,
      2
    );
    navigator.clipboard.writeText(payload).then(() => {
      setCopiedCockpitTuning(true);
      setTimeout(() => setCopiedCockpitTuning(false), 2200);
    });
  };

  const handleApplyStudioToJet = async () => {
    if (!studioCutoutDataUrl) return;
    const res = await registerLocalDecalSlot(studioSetName, studioSlot, studioCutoutDataUrl);
    setBuiltinDecalSet(res.setId);
    setStudioStatus({ type: 'ok', text: `Applied ${res.fileName} (saved in browser)` });
  };

  const handleSaveStudioToDisk = async () => {
    if (!studioCutoutDataUrl) return;
    setStudioSavingDisk(true);
    try {
      const res = await saveDecalToProjectDisk(studioSetName, studioSlot, studioCutoutDataUrl);
      setBuiltinDecalSet(res.setId);
      setStudioStatus({ type: 'ok', text: `Saved to public/decal/${res.fileName}` });
    } catch (err) {
      setStudioStatus({
        type: 'err',
        text: err instanceof Error ? err.message : 'Save failed',
      });
    } finally {
      setStudioSavingDisk(false);
    }
  };

  const handleDownloadStudioWebp = () => {
    if (!studioCutoutDataUrl) return;
    const clean = (studioSetName.trim() || 'Custom').replace(/[^a-zA-Z0-9_-]+/g, '') || 'Custom';
    const ext = studioCutoutDataUrl.startsWith('data:image/webp') ? 'webp' : 'png';
    const a = document.createElement('a');
    a.href = studioCutoutDataUrl;
    a.download = `${clean}-${studioSlot}.${ext}`;
    a.click();
  };

  const handleCopyHeroinePrompt = () => {
    const prompt = buildHeroineDecalPrompt(studioSetName, studioSlot);
    navigator.clipboard.writeText(prompt).then(() => {
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2000);
    });
  };

  const availablePrefixOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: { id: string; prefix: string; label: string }[] = [];
    for (const set of decalSets) {
      const prefix = set.name.replace(/[^a-zA-Z0-9_-]+/g, '') || 'Custom';
      if (seen.has(prefix.toLowerCase())) continue;
      seen.add(prefix.toLowerCase());
      list.push({ id: set.id, prefix, label: set.name });
    }
    return list;
  }, [decalSets]);

  const stepSetPrefix = (delta: -1 | 1) => {
    if (availablePrefixOptions.length === 0) return;
    const cleanCurrent = (studioSetName.trim() || '').replace(/[^a-zA-Z0-9_-]+/g, '').toLowerCase();
    const curIdx = availablePrefixOptions.findIndex(
      (o) => o.prefix.toLowerCase() === cleanCurrent
    );
    const nextIdx =
      curIdx === -1
        ? delta > 0
          ? 0
          : availablePrefixOptions.length - 1
        : (curIdx + delta + availablePrefixOptions.length) % availablePrefixOptions.length;
    setStudioSetName(availablePrefixOptions[nextIdx].prefix);
  };

  const loadableDecalOptions = useMemo(() => {
    const items: {
      key: string;
      label: string;
      fileName: string;
      url: string;
      slot: DecalSlot;
    }[] = [];
    for (const set of decalSets) {
      for (const slot of DECAL_SLOTS) {
        const asset = set.slots[slot];
        if (!asset) continue;
        items.push({
          key: `${set.id}:${slot}`,
          label: `${asset.fileName} (${asset.source})`,
          fileName: asset.fileName,
          url: asset.url,
          slot,
        });
      }
    }
    return items;
  }, [decalSets]);

  const activeLoadOption = useMemo(() => {
    if (loadableDecalOptions.length === 0) return null;
    return (
      loadableDecalOptions.find((item) => item.key === studioLoadKey) ??
      loadableDecalOptions[0]
    );
  }, [loadableDecalOptions, studioLoadKey]);

  const loadOptionIntoStudio = (
    option: { key: string; fileName: string; url: string } | null
  ) => {
    if (!option) return;
    setStudioLoadKey(option.key);
    setStudioSourceUrl(option.url);
    setStudioStatus({
      type: 'info',
      text: `Loaded ${option.fileName} — adjust tolerance/slot & Apply, Save Disk, or WebP.`,
    });
  };

  const stepLoadOption = (delta: -1 | 1) => {
    if (loadableDecalOptions.length === 0) return;
    const curIdx = activeLoadOption
      ? loadableDecalOptions.findIndex((o) => o.key === activeLoadOption.key)
      : -1;
    const nextIdx =
      curIdx === -1
        ? 0
        : (curIdx + delta + loadableDecalOptions.length) % loadableDecalOptions.length;
    loadOptionIntoStudio(loadableDecalOptions[nextIdx]);
  };

  const handleRescanDiskDecals = async () => {
    await refreshAvailableDecalSets(true);
    setDecalSets(getAvailableDecalSets());
    if (builtinJetRef.current) {
      builtinJetRef.current.refreshDecalUniforms();
      requestRenderRef.current();
    }
    setStudioStatus({ type: 'info', text: 'Rescanned public/decal/.' });
  };

  const handleToggleCollapse = (nodeIndex: number) => {
    setCollapsedNodes((prev) => {
      const next = new Set(prev);
      if (next.has(nodeIndex)) next.delete(nodeIndex);
      else next.add(nodeIndex);
      return next;
    });
  };

  // Tree-filtered parts list: respects search filter, empty-frame toggle, and collapsed branches
  const filteredParts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const byIndex = new Map<number, DnmPartInfo>();
    for (const p of parts) byIndex.set(p.index, p);

    // When searching, show matching rows + their ancestors so nesting stays readable
    if (q) {
      const matchSet = new Set<number>();
      for (const p of parts) {
        if (!showEmptyFrames && !p.hasGeometry && p.childCount === 0) continue;
        const matches =
          p.name.toLowerCase().includes(q) ||
          p.fil.toLowerCase().includes(q) ||
          p.nodeType.toLowerCase().includes(q) ||
          (p.parentName && p.parentName.toLowerCase().includes(q)) ||
          `cla ${p.cla}`.includes(q);
        if (matches) {
          let cur: DnmPartInfo | undefined = p;
          while (cur) {
            matchSet.add(cur.index);
            cur = cur.parentIndex !== null ? byIndex.get(cur.parentIndex) : undefined;
          }
        }
      }
      return parts.filter((p) => matchSet.has(p.index));
    }

    // Standard tree traversal filtering: hide descendants of collapsed parents
    const result: DnmPartInfo[] = [];
    for (const p of parts) {
      // Check if any ancestor is collapsed
      let hiddenByCollapse = false;
      let parentIdx = p.parentIndex;
      while (parentIdx !== null) {
        if (collapsedNodes.has(parentIdx)) {
          hiddenByCollapse = true;
          break;
        }
        parentIdx = byIndex.get(parentIdx)?.parentIndex ?? null;
      }
      if (hiddenByCollapse) continue;

      if (!showEmptyFrames && !p.hasGeometry && p.childCount === 0) continue;
      result.push(p);
    }
    return result;
  }, [parts, searchQuery, showEmptyFrames, collapsedNodes]);

  const hasVisibilityOverrides = useMemo(
    () => isolatedNodeIndex !== null || parts.some((p) => p.visibilityOverride !== null),
    [isolatedNodeIndex, parts]
  );

  const suitabilityWarnings = useMemo(() => {
    if (!modelStats) return [];
    const warnings: string[] = [];
    if (modelStats.visibleFaces === 0) {
      warnings.push('No visible faces in current pose (try STA 0/1 or Show Hidden)');
    }
    if (modelStats.missingFilNames.length > 0) {
      warnings.push(
        `Missing external FIL: ${modelStats.missingFilNames.slice(0, 3).join(', ')}${
          modelStats.missingFilNames.length > 3 ? '…' : ''
        }`
      );
    }
    if (modelStats.totalFaces > 12000) {
      warnings.push(
        `High polygon count (${modelStats.totalFaces.toLocaleString()} faces) may lower swarm FPS`
      );
    }
    return warnings;
  }, [modelStats]);

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#0b1018] text-white select-none"
      onWheel={(e) => e.stopPropagation()}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".dnm,.srf,.txt"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleIncomingFiles(e.target.files);
          }
          e.target.value = '';
        }}
      />
      <input
        ref={decalFileInputRef}
        type="file"
        accept=".png,.webp,.jpg,.jpeg,.svg,image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleIncomingDecalImages(Array.from(e.target.files));
          }
          e.target.value = '';
        }}
      />

      {/* Top Toolbar */}
      <header className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 bg-neutral-950 border-b border-white/10 shrink-0">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 pr-2 border-r border-white/15">
            <Layers className="w-4 h-4 text-sky-400" />
            <span className="text-xs font-semibold tracking-wide uppercase text-white">
              Model Inspector
            </span>
          </div>

          {/* Source Toggle: Built-in (default) vs .DNM */}
          <div className="flex items-center gap-0.5 bg-neutral-900 p-0.5 rounded-lg border border-white/15">
            <button
              type="button"
              onClick={() => setViewerSource('builtin')}
              className={`px-2.5 py-1 text-[11px] font-mono rounded-md transition-colors ${
                viewerSource === 'builtin'
                  ? 'bg-sky-500/25 text-sky-200 font-semibold border border-sky-400/40'
                  : 'text-white/60 hover:text-white hover:bg-white/5 border border-transparent'
              }`}
              title="Inspect built-in procedural fighters, SVG liveries, and SDF cockpit"
            >
              Built-in
            </button>
            <button
              type="button"
              onClick={() => setViewerSource('dnm')}
              className={`px-2.5 py-1 text-[11px] font-mono rounded-md transition-colors ${
                viewerSource === 'dnm'
                  ? 'bg-sky-500/25 text-sky-200 font-semibold border border-sky-400/40'
                  : 'text-white/60 hover:text-white hover:bg-white/5 border border-transparent'
              }`}
              title="Inspect external YSFlight .DNM / .SRF meshes"
            >
              .DNM
            </button>
          </div>

          {/* Model Stepper & Selector */}
          <div className="flex items-center gap-1">
            <button
              onClick={() => handleStepModel(-1)}
              disabled={viewerSource === 'dnm' && allModelIds.length === 0}
              className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 disabled:opacity-35 text-white/80 hover:text-white border border-white/10 transition-colors"
              title="Previous Model (Left Arrow)"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            {viewerSource === 'builtin' ? (
              <select
                value={builtinProfile}
                onChange={(e) => setBuiltinProfile(e.target.value as ProceduralProfileId)}
                className="bg-neutral-900 text-xs font-mono text-white border border-white/15 rounded-lg px-2.5 py-1.5 max-w-[260px] focus:outline-none focus:border-sky-400"
              >
                {BUILTIN_PROFILES.map((opt, idx) => (
                  <option key={opt.id} value={opt.id}>
                    {`${idx + 1}. ${opt.label} (${opt.id})`}
                  </option>
                ))}
              </select>
            ) : (
              <select
                value={modelId}
                onChange={(e) => setModelId(e.target.value)}
                className="bg-neutral-900 text-xs font-mono text-white border border-white/15 rounded-lg px-2.5 py-1.5 max-w-[260px] focus:outline-none focus:border-sky-400"
              >
                {customModels.length > 0 && (
                  <optgroup label={`Dropped Local Files (${customModels.length})`}>
                    {customModels.map((opt, idx) => (
                      <option key={opt.id} value={opt.id}>
                        {`[Local ${idx + 1}] ${opt.fileName}`}
                      </option>
                    ))}
                  </optgroup>
                )}
                {availableBuiltinOptions.length > 0 && (
                  <optgroup label={`public/dnm/ Models (${availableBuiltinOptions.length})`}>
                    {availableBuiltinOptions.map((opt, idx) => (
                      <option key={opt.id} value={opt.id}>
                        {`${idx + 1}. ${opt.id}.dnm — ${opt.label}`}
                      </option>
                    ))}
                  </optgroup>
                )}
                {customModels.length === 0 && availableBuiltinOptions.length === 0 && (
                  <option value="">No .dnm files in public/dnm/ — drop a file</option>
                )}
              </select>
            )}

            <button
              onClick={() => handleStepModel(1)}
              disabled={viewerSource === 'dnm' && allModelIds.length === 0}
              className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 disabled:opacity-35 text-white/80 hover:text-white border border-white/10 transition-colors"
              title="Next Model (Right Arrow)"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            <span className="text-[11px] font-mono tabular-nums text-white/45 px-1.5">
              {viewerSource === 'builtin'
                ? `${currentBuiltinIndex + 1}/${BUILTIN_PROFILES.length}`
                : allModelIds.length > 0
                  ? `${currentModelIndex + 1}/${allModelIds.length}`
                  : '0/0'}
            </span>
          </div>

          <div className="h-4 w-px bg-white/15 hidden md:block" />

          {viewerSource === 'builtin' ? (
            /* Team Selector for Built-in Airframes */
            <div className="flex items-center gap-1 bg-neutral-900 p-0.5 rounded-lg border border-white/10">
              {(['orange', 'purple'] as Team[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setBuiltinTeam(t)}
                  className={`px-2.5 py-1 text-[11px] font-mono rounded-md transition-colors capitalize ${
                    builtinTeam === t
                      ? t === 'orange'
                        ? 'bg-orange-500/25 text-orange-200 font-semibold border border-orange-400/45'
                        : 'bg-purple-500/25 text-purple-200 font-semibold border border-purple-400/45'
                      : 'text-white/60 hover:text-white hover:bg-white/5 border border-transparent'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          ) : (
            /* Pose Mode Selector for .DNM */
            <div className="flex items-center gap-1 bg-neutral-900 p-0.5 rounded-lg border border-white/10">
              {POSE_OPTIONS.map((p) => (
                <button
                  key={p.id}
                  onClick={() => setPoseMode(p.id)}
                  title={p.hint}
                  className={`px-2 py-1 text-[11px] font-mono rounded-md transition-colors ${
                    poseMode === p.id
                      ? 'bg-sky-500/25 text-sky-200 font-semibold border border-sky-400/40'
                      : 'text-white/60 hover:text-white hover:bg-white/5 border border-transparent'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-1.5">
          {viewerSource === 'builtin' && (
            <>
              <button
                type="button"
                onClick={() => setShowCanopyShell((v) => !v)}
                className={`px-2 py-1.5 text-[11px] font-mono rounded-lg border flex items-center gap-1 transition-colors ${
                  showCanopyShell
                    ? 'bg-sky-500/20 text-sky-200 border-sky-400/40'
                    : 'bg-white/5 text-white/55 hover:text-white border-white/10 hover:bg-white/10'
                }`}
                title="Toggle inverted-normal smoked canopy shell"
              >
                {showCanopyShell ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                <span>Canopy</span>
              </button>

              <button
                type="button"
                onClick={() => setShowSdfPilot((v) => !v)}
                className={`px-2 py-1.5 text-[11px] font-mono rounded-lg border flex items-center gap-1 transition-colors ${
                  showSdfPilot
                    ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
                    : 'bg-white/5 text-white/55 hover:text-white border-white/10 hover:bg-white/10'
                }`}
                title="Toggle raymarched SDF pilot & HUD interior"
              >
                {showSdfPilot ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                <span>SDF Pilot</span>
              </button>
            </>
          )}

          <button
            onClick={() => setWireframe((v) => !v)}
            className={`px-2 py-1.5 text-[11px] font-mono rounded-lg border flex items-center gap-1 transition-colors ${
              wireframe
                ? 'bg-emerald-500/25 text-emerald-200 border-emerald-400/40'
                : 'bg-white/5 text-white/70 hover:text-white border-white/10 hover:bg-white/10'
            }`}
            title="Toggle Wireframe"
          >
            <Box className="w-3.5 h-3.5" />
            <span>Wire</span>
          </button>

          {viewerSource === 'dnm' && (
            <button
              onClick={() => setShowHiddenParts((v) => !v)}
              className={`px-2 py-1.5 text-[11px] font-mono rounded-lg border flex items-center gap-1 transition-colors ${
                showHiddenParts
                  ? 'bg-amber-500/25 text-amber-200 border-amber-400/40'
                  : 'bg-white/5 text-white/70 hover:text-white border-white/10 hover:bg-white/10'
              }`}
              title="Reveal parts hidden in the current state (landing gear, missiles, bays)"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Show Hidden</span>
            </button>
          )}

          <button
            onClick={() => setShowAxes((v) => !v)}
            className={`px-2 py-1.5 text-[11px] font-mono rounded-lg border flex items-center gap-1 transition-colors ${
              showAxes
                ? 'bg-white/15 text-white border-white/25'
                : 'bg-white/5 text-white/60 hover:text-white border-white/10'
            }`}
            title="Toggle Grid & Axes (+Z Blue = Forward)"
          >
            <Compass className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Axes</span>
          </button>

          <button
            onClick={() => setSidebarOpen((v) => !v)}
            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-white/75 hover:text-white border border-white/10 transition-colors"
            title={sidebarOpen ? 'Hide Inspector Panel' : 'Show Inspector Panel'}
          >
            {sidebarOpen ? (
              <PanelRightClose className="w-4 h-4" />
            ) : (
              <PanelRightOpen className="w-4 h-4" />
            )}
          </button>

          <button
            onClick={onClose}
            className="px-2.5 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 border border-rose-400/35 flex items-center gap-1 text-xs font-medium transition-colors"
            title="Return to Simulation (Esc)"
          >
            <X className="w-3.5 h-3.5" />
            <span>Close</span>
          </button>
        </div>
      </header>

      {/* Main Content: 3D Viewport + Collapsible Part Inspector */}
      <div className="flex-1 flex min-h-0 relative">
        {/* 3D Viewport */}
        <div className="flex-1 relative min-w-0">
          <div ref={canvasHostRef} className="w-full h-full" />

          {/* Full-Viewport Drag & Drop Overlay */}
          {isDraggingFile && (
            <div className="absolute inset-3 z-20 rounded-xl border-2 border-dashed border-sky-400 bg-[#0b1018]/85 flex flex-col items-center justify-center gap-2 pointer-events-none">
              <Upload className="w-8 h-8 text-sky-400" />
              <div className="text-sm font-semibold text-white">
                Drop .dnm / .srf models or decal images (.png / .webp / .jpg / .svg)
              </div>
              <div className="text-xs text-white/60">
                Named files like Name-nose / Name-upper / Name-under / Name-tail(-l/-r) auto-group into sets
              </div>
            </div>
          )}

          {/* Loading / Error State */}
          {loading && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/55 pointer-events-none">
              <div className="px-4 py-2 rounded-xl bg-neutral-900 border border-white/15 text-xs font-mono text-sky-300">
                Loading {currentModelFileLabel}...
              </div>
            </div>
          )}

          {viewerSource === 'dnm' && !loading && !loadError && allModelIds.length === 0 && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="px-5 py-4 rounded-xl bg-neutral-950/90 border border-white/15 text-xs text-white/75 max-w-sm text-center space-y-1.5">
                <div className="font-semibold text-white">No .dnm models in public/dnm/</div>
                <div className="text-white/55">
                  Drag and drop any <span className="font-mono text-sky-300">.dnm</span> or{' '}
                  <span className="font-mono text-sky-300">.srf</span> file here, or switch to{' '}
                  <span className="text-white/85">Built-in</span> above.
                </div>
              </div>
            </div>
          )}

          {loadError && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="px-4 py-3 rounded-xl bg-rose-950/90 border border-rose-500/40 text-xs text-rose-200 max-w-md text-center">
                {loadError}
              </div>
            </div>
          )}

          {/* Top-Left Compact Hint & Selected Quick Readout */}
          <div className="absolute top-3 left-3 pointer-events-none flex flex-col gap-1.5 max-w-md">
            <div className="px-2.5 py-1 rounded-lg bg-neutral-950/85 border border-white/10 text-[11px] text-white/65">
              {viewerSource === 'builtin'
                ? 'Drag to orbit • Right-drag to pan • Scroll to zoom • Click Cockpit below to inspect SDF pilot'
                : 'Click any piece to inspect • Drag to orbit • Right-drag to pan • Scroll to zoom'}
            </div>

            {viewerSource === 'dnm' && hoveredPart && (
              <div className="px-2.5 py-1.5 rounded-lg bg-neutral-950/90 border border-sky-400/40 text-xs flex items-center gap-2">
                <Crosshair className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span className="text-white/55">Hover:</span>
                <span className="font-mono font-semibold text-sky-200">{hoveredPart.name}</span>
                <span className="font-mono text-[11px] text-white/50 truncate">
                  ({hoveredPart.fil})
                </span>
              </div>
            )}
          </div>

          {/* Bottom-Center Camera Presets Dock */}
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-1 px-2 py-1.5 rounded-xl bg-neutral-950/90 border border-white/15 shadow-xl">
            {(
              [
                ['iso', 'Iso'],
                ['front', 'Front (+Z)'],
                ['back', 'Rear (-Z)'],
                ['side', 'Side (+X)'],
                ['top', 'Top (+Y)'],
                ['bottom', 'Bottom (-Y)'],
              ] as [CameraPreset, string][]
            ).map(([preset, label]) => (
              <button
                key={preset}
                onClick={() => applyCameraPreset(preset)}
                className="px-2.5 py-1 text-[11px] font-mono text-white/75 hover:text-white hover:bg-white/10 rounded-lg transition-colors whitespace-nowrap"
              >
                {label}
              </button>
            ))}

            <div className="h-4 w-px bg-white/15 mx-0.5" />
            <button
              onClick={() => applyCameraPreset('cockpit')}
              className="px-2.5 py-1 text-[11px] font-mono text-emerald-200 bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/35 rounded-lg flex items-center gap-1 transition-colors whitespace-nowrap"
              title="Zoom straight onto the canopy & raymarched SDF pilot cockpit"
            >
              <Focus className="w-3 h-3" />
              <span>Cockpit</span>
            </button>

            {viewerSource === 'dnm' && selectedPart && (
              <>
                <div className="h-4 w-px bg-white/15 mx-1" />
                <button
                  onClick={focusSelectedPart}
                  className="px-2.5 py-1 text-[11px] font-mono text-amber-200 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/30 rounded-lg flex items-center gap-1 transition-colors whitespace-nowrap"
                >
                  <Focus className="w-3 h-3" />
                  <span>Focus Part</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Right-Side Inspector Panel */}
        {sidebarOpen && viewerSource === 'builtin' && (
          <aside className="w-80 lg:w-96 shrink-0 bg-neutral-950 border-l border-white/10 flex flex-col min-h-0">
            <div className="flex-1 overflow-y-auto p-3 space-y-4">
              {/* Airframe Profile List */}
              <div className="space-y-2">
                <div className="text-[11px] font-mono uppercase tracking-wider text-white/50">
                  Built-in Airframe ({BUILTIN_PROFILES.length})
                </div>
                <div className="space-y-1">
                  {BUILTIN_PROFILES.map((p) => {
                    const active = p.id === builtinProfile;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setBuiltinProfile(p.id)}
                        className={`w-full text-left px-2.5 py-2 rounded-lg border transition-colors ${
                          active
                            ? 'bg-sky-500/15 border-sky-400/45 text-white'
                            : 'bg-white/[0.03] border-white/10 text-white/75 hover:bg-white/[0.06] hover:text-white'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold">{p.label}</span>
                          <span className="text-[10px] font-mono text-sky-300/80 uppercase">
                            {p.id}
                          </span>
                        </div>
                        <div className="text-[11px] text-white/50 mt-0.5">{p.role}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Heroine & Custom Decal Sets (Nose / Upper / Under / Tail / Tail-L / Tail-R) */}
              <div className="pt-3 border-t border-white/10 space-y-2.5">
                {(() => {
                  const decalOptions: string[] = [
                    'default',
                    ...decalSets.map((s) => s.id),
                    'classic',
                    'none',
                  ];
                  const rawDecalIdx = decalOptions.indexOf(builtinDecalSet);
                  const decalIdx = rawDecalIdx >= 0 ? rawDecalIdx : 0;
                  const stepDecalSet = (delta: -1 | 1) => {
                    const nextIdx = (decalIdx + delta + decalOptions.length) % decalOptions.length;
                    setBuiltinDecalSet(decalOptions[nextIdx]);
                  };
                  const activeSet =
                    builtinDecalSet !== 'classic' && builtinDecalSet !== 'none'
                      ? decalSets.find((s) => s.id === resolvedBuiltinDecalSet) ?? null
                      : null;
                  const slotBadges: { key: DecalSlot; label: string }[] = [
                    { key: 'nose', label: 'N' },
                    { key: 'upper', label: 'Up' },
                    { key: 'under', label: 'Un' },
                    { key: 'tail', label: 'T' },
                    { key: 'tail-l', label: 'L' },
                    { key: 'tail-r', label: 'R' },
                  ];
                  const hasLocal = activeSet
                    ? Object.values(activeSet.slots).some((s) => s?.source === 'local')
                    : false;
                  const centerLabel =
                    builtinDecalSet === 'default'
                      ? `Auto Set (${getDefaultDecalSetForProfile(builtinProfile) ?? 'classic'})`
                      : builtinDecalSet === 'classic'
                        ? 'Classic Nose Only'
                        : builtinDecalSet === 'none'
                          ? 'No Decals'
                          : activeSet?.name ?? builtinDecalSet;

                  return (
                    <>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-mono uppercase tracking-wider text-white/50">
                          Decal Sets ({decalSets.length})
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleRescanDiskDecals()}
                          title="Rescan public/decal/ for newly added files"
                          className="p-0.5 rounded text-white/45 hover:text-sky-300 hover:bg-white/10 transition-colors"
                        >
                          <RefreshCw className="w-3 h-3" />
                        </button>
                      </div>
                      <span className="text-[10px] font-mono text-fuchsia-300/85 truncate">
                        {resolvedBuiltinDecalSet} ({decalIdx + 1}/{decalOptions.length})
                      </span>
                    </div>

                    {/* Tail Left Mirroring Control */}
                    <label className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-white/[0.03] border border-white/10 text-[11px] cursor-pointer hover:bg-white/[0.05]">
                      <span className="text-white/80">Invert Left Tail (mirror L/R)</span>
                      <input
                        type="checkbox"
                        checked={tailInvertLeft}
                        onChange={(e) => setTailInvertLeft(e.target.checked)}
                        className="accent-fuchsia-400"
                      />
                    </label>

                    {/* Compact [<] Auto Set / Active Set [>] cycler */}
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => stepDecalSet(-1)}
                        title="Previous decal set"
                        className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.12] border border-white/15 text-white/75 hover:text-white transition-colors shrink-0"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setBuiltinDecalSet('default')}
                        title="Reset to Auto Set for active profile"
                        className={`flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border text-[11px] font-mono text-center truncate transition-colors ${
                          builtinDecalSet === 'default'
                            ? 'bg-fuchsia-500/20 border-fuchsia-400/45 text-fuchsia-100'
                            : builtinDecalSet === 'classic'
                              ? 'bg-amber-500/20 border-amber-400/45 text-amber-100'
                              : builtinDecalSet === 'none'
                                ? 'bg-white/15 border-white/40 text-white'
                                : 'bg-fuchsia-500/12 border-fuchsia-400/35 text-fuchsia-100 hover:bg-fuchsia-500/20'
                        }`}
                      >
                        {centerLabel}
                      </button>
                      <button
                        type="button"
                        onClick={() => stepDecalSet(1)}
                        title="Next decal set"
                        className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.12] border border-white/15 text-white/75 hover:text-white transition-colors shrink-0"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* Single dynamic bar showing active set [ SetName [N][Up][Un][T][L][R] [delete] ] */}
                    <div
                      className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border transition-colors ${
                        activeSet
                          ? 'bg-fuchsia-500/18 border-fuchsia-400/45 text-white'
                          : 'bg-white/[0.03] border-white/10 text-white/55'
                      }`}
                    >
                      <div className="flex-1 min-w-0 flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium truncate">
                          {activeSet
                            ? activeSet.name
                            : builtinDecalSet === 'classic'
                              ? 'Classic Nose Only'
                              : 'No Decals'}
                        </span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          {slotBadges.map((b) => {
                            const present = Boolean(activeSet?.slots[b.key]);
                            return (
                              <span
                                key={b.key}
                                title={
                                  activeSet
                                    ? present
                                      ? `${activeSet.name}-${b.key} active`
                                      : `No -${b.key} in set (empty)`
                                    : `${b.label} slot inactive`
                                }
                                className={`px-1 py-0.5 text-[9px] font-mono rounded ${
                                  present
                                    ? 'bg-fuchsia-400/25 text-fuchsia-200 border border-fuchsia-400/40'
                                    : 'bg-white/[0.03] text-white/25 border border-white/5'
                                }`}
                              >
                                {b.label}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                      {hasLocal && activeSet && (
                        <button
                          type="button"
                          title="Delete browser-saved local slots in this set"
                          onClick={() => {
                            for (const slot of DECAL_SLOTS) {
                              const asset = activeSet.slots[slot];
                              if (asset?.source === 'local') {
                                void removeLocalDecalSlot(asset.fileName);
                              }
                            }
                          }}
                          className="p-1 text-white/45 hover:text-rose-300 transition-colors shrink-0"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </>
                  );
                })()}

                {/* Decal Set Studio & Cutout Importer */}
                <div className="rounded-xl border border-white/12 bg-white/[0.025] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setStudioOpen((v) => !v)}
                    className="w-full px-2.5 py-2 flex items-center justify-between text-left hover:bg-white/[0.04] transition-colors"
                  >
                    <span className="flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-sky-300">
                      <Scissors className="w-3.5 h-3.5" />
                      <span>Decal Cutout Studio</span>
                    </span>
                    {studioOpen ? (
                      <ChevronDown className="w-3.5 h-3.5 text-white/50" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-white/50" />
                    )}
                  </button>

                  {studioOpen && (
                    <div className="p-2.5 pt-1 border-t border-white/10 space-y-2.5">
                      {/* Set Prefix Dropdown [<][set prefix][>] + Optional Custom Input */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[10px] font-mono text-white/50">
                          <span>Set Prefix</span>
                          <span className="text-sky-300">
                            {(studioSetName.trim() || 'Custom').replace(/[^a-zA-Z0-9_-]+/g, '')}-{studioSlot}.webp
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => stepSetPrefix(-1)}
                            disabled={availablePrefixOptions.length === 0}
                            className="p-1 rounded-md bg-white/[0.04] hover:bg-white/[0.12] border border-white/15 text-white/75 hover:text-white disabled:opacity-40 transition-colors"
                            title="Previous set prefix"
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                          </button>
                          <select
                            value={
                              availablePrefixOptions.find(
                                (o) =>
                                  o.prefix.toLowerCase() ===
                                  (studioSetName.trim() || '').replace(/[^a-zA-Z0-9_-]+/g, '').toLowerCase()
                              )?.prefix ?? studioSetName
                            }
                            onChange={(e) => setStudioSetName(e.target.value)}
                            className="flex-1 min-w-0 px-2 py-1 rounded-md bg-neutral-900 border border-white/15 text-xs font-mono text-white focus:outline-none focus:border-sky-400"
                          >
                            {availablePrefixOptions.map((opt) => (
                              <option key={opt.id} value={opt.prefix}>
                                {opt.prefix} ({opt.label})
                              </option>
                            ))}
                            {!availablePrefixOptions.some(
                              (o) =>
                                o.prefix.toLowerCase() ===
                                (studioSetName.trim() || '').replace(/[^a-zA-Z0-9_-]+/g, '').toLowerCase()
                            ) && (
                              <option value={studioSetName}>
                                {studioSetName || 'Custom'} (custom)
                              </option>
                            )}
                          </select>
                          <button
                            type="button"
                            onClick={() => stepSetPrefix(1)}
                            disabled={availablePrefixOptions.length === 0}
                            className="p-1 rounded-md bg-white/[0.04] hover:bg-white/[0.12] border border-white/15 text-white/75 hover:text-white disabled:opacity-40 transition-colors"
                            title="Next set prefix"
                          >
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <input
                          type="text"
                          value={studioSetName}
                          onChange={(e) => setStudioSetName(e.target.value)}
                          placeholder="Or type custom prefix (e.g. AceHeroine)"
                          className="w-full px-2 py-1 rounded-md bg-neutral-900/75 border border-white/10 text-[11px] font-mono text-white/85 focus:outline-none focus:border-sky-400"
                        />
                      </div>

                      {/* Load Existing Decal [<][load prefix][>] for Cutout Rework or Slot Reuse */}
                      {loadableDecalOptions.length > 0 && (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[10px] font-mono text-white/50">
                            <span>Load Existing</span>
                            <span className="text-white/40">Rework / reuse</span>
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => stepLoadOption(-1)}
                              className="p-1 rounded-md bg-white/[0.04] hover:bg-white/[0.12] border border-white/15 text-white/75 hover:text-white transition-colors"
                              title="Load previous existing decal into Studio"
                            >
                              <ChevronLeft className="w-3.5 h-3.5" />
                            </button>
                            <select
                              value={activeLoadOption?.key ?? ''}
                              onChange={(e) => {
                                const chosen =
                                  loadableDecalOptions.find((o) => o.key === e.target.value) ?? null;
                                loadOptionIntoStudio(chosen);
                              }}
                              className="flex-1 min-w-0 px-2 py-1 rounded-md bg-neutral-900 border border-white/15 text-[11px] font-mono text-sky-100 focus:outline-none focus:border-sky-400"
                            >
                              {loadableDecalOptions.map((opt) => (
                                <option key={opt.key} value={opt.key}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => stepLoadOption(1)}
                              className="p-1 rounded-md bg-white/[0.04] hover:bg-white/[0.12] border border-white/15 text-white/75 hover:text-white transition-colors"
                              title="Load next existing decal into Studio"
                            >
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => loadOptionIntoStudio(activeLoadOption)}
                              className="px-2 py-1 rounded-md bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-sky-100 text-[10px] font-mono transition-colors shrink-0"
                              title="Reload selected image into Studio cutout preview"
                            >
                              Load
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Slot Picker */}
                      <div className="space-y-1">
                        <div className="text-[10px] font-mono text-white/50">Airframe Slot</div>
                        <div className="grid grid-cols-3 gap-1">
                          {DECAL_SLOTS.map((s) => (
                            <button
                              key={s}
                              type="button"
                              onClick={() => setStudioSlot(s)}
                              className={`px-1 py-1 rounded text-[10px] font-mono border text-center transition-colors ${
                                studioSlot === s
                                  ? 'bg-fuchsia-500/25 border-fuchsia-400/50 text-fuchsia-100 font-semibold'
                                  : 'bg-white/[0.03] border-white/10 text-white/65 hover:text-white'
                              }`}
                            >
                              {s}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Import Image + Copy AI Prompt (Zero API Key) */}
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => decalFileInputRef.current?.click()}
                          className="px-2 py-1.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-sky-100 text-[11px] font-medium flex items-center justify-center gap-1 transition-colors"
                        >
                          <ImagePlus className="w-3.5 h-3.5" />
                          <span>Import Image</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleCopyHeroinePrompt}
                          className={`px-2 py-1.5 rounded-lg border text-[11px] font-medium flex items-center justify-center gap-1 transition-colors ${
                            copiedPrompt
                              ? 'bg-emerald-500/25 border-emerald-400/45 text-emerald-100'
                              : 'bg-white/5 hover:bg-white/10 border-white/15 text-white/80'
                          }`}
                          title="Copy an adult-heroine solid-background Nano Banana / Gemini sticker prompt to clipboard"
                        >
                          {copiedPrompt ? <Check className="w-3.5 h-3.5" /> : <Sparkles className="w-3.5 h-3.5" />}
                          <span>{copiedPrompt ? 'Copied!' : 'AI Prompt'}</span>
                        </button>
                      </div>

                      {/* Transparent Cutout Preview & Controls */}
                      {studioCutoutDataUrl && (
                        <div className="space-y-2 pt-1 border-t border-white/10">
                          <div
                            className="w-full h-36 rounded-lg border border-white/15 flex items-center justify-center overflow-hidden p-1.5"
                            style={{
                              backgroundImage:
                                'linear-gradient(45deg, #1e293b 25%, transparent 25%), linear-gradient(-45deg, #1e293b 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #1e293b 75%), linear-gradient(-45deg, transparent 75%, #1e293b 75%)',
                              backgroundSize: '14px 14px',
                              backgroundPosition: '0 0, 0 7px, 7px -7px, -7px 0',
                              backgroundColor: '#0f172a',
                            }}
                          >
                            <img
                              src={studioCutoutDataUrl}
                              alt="Decal cutout preview"
                              className="max-w-full max-h-full object-contain"
                            />
                          </div>

                          <label className="flex items-center justify-between text-[11px] cursor-pointer">
                            <span className="text-white/75">Auto Cut Solid Background</span>
                            <input
                              type="checkbox"
                              checked={cutoutAutoBg}
                              onChange={(e) => setCutoutAutoBg(e.target.checked)}
                              className="accent-sky-400"
                            />
                          </label>

                          {cutoutAutoBg && (
                            <div className="space-y-0.5">
                              <div className="flex justify-between text-[10px] font-mono text-white/60">
                                <span>Edge Tolerance</span>
                                <span className="text-sky-200">{cutoutTolerance}</span>
                              </div>
                              <input
                                type="range"
                                min={8}
                                max={120}
                                step={2}
                                value={cutoutTolerance}
                                onChange={(e) => setCutoutTolerance(parseInt(e.target.value, 10))}
                                className="w-full accent-sky-400 h-1.5 cursor-pointer"
                              />
                            </div>
                          )}

                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={cutoutAutoCrop}
                                onChange={(e) => setCutoutAutoCrop(e.target.checked)}
                                className="accent-sky-400"
                              />
                              <span className="text-white/75">Tight Crop</span>
                            </label>
                            <div className="flex items-center gap-1">
                              {(['none', 'white', 'dark'] as const).map((m) => (
                                <button
                                  key={m}
                                  type="button"
                                  onClick={() => setCutoutOutline(m)}
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono border capitalize ${
                                    cutoutOutline === m
                                      ? 'bg-sky-500/25 border-sky-400/50 text-sky-100'
                                      : 'bg-white/[0.03] border-white/10 text-white/55'
                                  }`}
                                >
                                  {m}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="grid grid-cols-3 gap-1">
                            <button
                              type="button"
                              onClick={() => void handleApplyStudioToJet()}
                              className="px-2 py-1.5 rounded-lg bg-fuchsia-500/25 hover:bg-fuchsia-500/35 border border-fuchsia-400/45 text-fuchsia-100 text-[10px] font-semibold flex items-center justify-center gap-1 transition-colors"
                            >
                              <Check className="w-3 h-3" />
                              <span>Apply</span>
                            </button>
                            <button
                              type="button"
                              disabled={studioSavingDisk}
                              onClick={() => void handleSaveStudioToDisk()}
                              className="px-2 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-100 text-[10px] font-semibold flex items-center justify-center gap-1 transition-colors disabled:opacity-50"
                              title="Write transparent WebP directly to public/decal/"
                            >
                              <Save className="w-3 h-3" />
                              <span>{studioSavingDisk ? 'Saving' : 'Save Disk'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={handleDownloadStudioWebp}
                              className="px-2 py-1.5 rounded-lg bg-white/5 hover:bg-white/15 border border-white/15 text-white/80 text-[10px] font-medium flex items-center justify-center gap-1 transition-colors"
                              title="Download transparent cutout WebP"
                            >
                              <Download className="w-3 h-3" />
                              <span>WebP</span>
                            </button>
                          </div>
                        </div>
                      )}

                      {studioStatus && (
                        <div
                          className={`px-2 py-1.5 rounded-md text-[10px] font-mono ${
                            studioStatus.type === 'err'
                              ? 'bg-rose-500/15 text-rose-200 border border-rose-500/30'
                              : studioStatus.type === 'ok'
                                ? 'bg-emerald-500/15 text-emerald-200 border border-emerald-500/30'
                                : 'bg-sky-500/15 text-sky-200 border border-sky-500/30'
                          }`}
                        >
                          {studioStatus.text}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Live Placement Tuner (2D Blueprint Drag + Scale/Rotate/Opacity/Mirror + Copy JSON) */}
                <DecalPlacementPanel
                  placement={decalPlacement}
                  onChange={setDecalPlacement}
                  tailInvertLeft={tailInvertLeft}
                  onTailInvertLeftChange={setTailInvertLeft}
                  profile={builtinProfile}
                  decalSetId={resolvedBuiltinDecalSet}
                />
              </div>

              {/* SVG Livery Scheme */}
              {(() => {
                const schemeOptions: (LiverySchemeId | 'default')[] = ['default', ...LIVERY_SCHEMES];
                const schemeIdx = Math.max(0, schemeOptions.indexOf(builtinScheme));
                const stepScheme = (delta: -1 | 1) => {
                  const nextIdx = (schemeIdx + delta + schemeOptions.length) % schemeOptions.length;
                  setBuiltinScheme(schemeOptions[nextIdx]);
                };
                return (
                  <div className="pt-3 border-t border-white/10 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono uppercase tracking-wider text-white/50">
                        SVG Livery Scheme
                      </span>
                      <span className="text-[10px] font-mono text-white/45 truncate">
                        {resolvedBuiltinScheme} ({schemeIdx + 1}/{schemeOptions.length})
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => stepScheme(-1)}
                        title="Previous SVG livery scheme"
                        className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.12] border border-white/15 text-white/75 hover:text-white transition-colors shrink-0"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setBuiltinScheme('default')}
                        title="Reset to Profile Default scheme"
                        className={`flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border text-[11px] font-mono text-center truncate transition-colors ${
                          builtinScheme === 'default'
                            ? 'bg-sky-500/20 border-sky-400/45 text-sky-100'
                            : 'bg-sky-500/10 border-sky-400/30 text-sky-200 hover:bg-sky-500/20'
                        }`}
                      >
                        {builtinScheme === 'default'
                          ? `Profile Default (${getDefaultSchemeForProfile(builtinProfile)})`
                          : builtinScheme}
                      </button>
                      <button
                        type="button"
                        onClick={() => stepScheme(1)}
                        title="Next SVG livery scheme"
                        className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.12] border border-white/15 text-white/75 hover:text-white transition-colors shrink-0"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* Classic SVG Nose Art Decal (renders simultaneously alongside Decal Sets) */}
              {(() => {
                const noseArtOptions: (NoseArtId | 'default')[] = [
                  'default',
                  ...NOSE_ART_VARIATIONS,
                  'none',
                ];
                const noseIdx = Math.max(0, noseArtOptions.indexOf(builtinNoseArt));
                const applyNoseChoice = (next: NoseArtId | 'default') => {
                  if (builtinDecalSet === 'none' && next !== 'none') {
                    setBuiltinDecalSet('classic');
                  }
                  setBuiltinNoseArt(next);
                };
                const stepNoseArt = (delta: -1 | 1) => {
                  const nextIdx = (noseIdx + delta + noseArtOptions.length) % noseArtOptions.length;
                  applyNoseChoice(noseArtOptions[nextIdx]);
                };
                return (
                  <div className="pt-3 border-t border-white/10 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono uppercase tracking-wider text-white/50">
                        Classic Nose Art
                      </span>
                      <span className="text-[10px] font-mono text-white/45 truncate">
                        {resolvedBuiltinNoseArt} ({noseIdx + 1}/{noseArtOptions.length})
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => stepNoseArt(-1)}
                        title="Previous classic nose art"
                        className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.12] border border-white/15 text-white/75 hover:text-white transition-colors shrink-0"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => applyNoseChoice('default')}
                        title="Reset to Profile Default nose art"
                        className={`flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border text-[11px] font-mono text-center truncate transition-colors ${
                          builtinNoseArt === 'default'
                            ? 'bg-amber-500/20 border-amber-400/45 text-amber-100'
                            : 'bg-amber-500/10 border-amber-400/30 text-amber-200 hover:bg-amber-500/20'
                        }`}
                      >
                        {builtinNoseArt === 'default'
                          ? `Default (${getDefaultNoseArtForProfile(builtinProfile)})`
                          : builtinNoseArt}
                      </button>
                      <button
                        type="button"
                        onClick={() => stepNoseArt(1)}
                        title="Next classic nose art"
                        className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.12] border border-white/15 text-white/75 hover:text-white transition-colors shrink-0"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* Canopy & SDF Cockpit Layer Isolation */}
              <div className="pt-3 border-t border-white/10 space-y-2">
                <div className="text-[11px] font-mono uppercase tracking-wider text-white/50">
                  Cockpit & SDF Layers
                </div>

                <button
                  type="button"
                  onClick={() => applyCameraPreset('cockpit')}
                  className="w-full px-3 py-2 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-100 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Focus className="w-3.5 h-3.5" />
                  <span>Focus Cockpit Close-Up</span>
                </button>

                <div className="space-y-1.5 text-xs">
                  <label className="flex items-center justify-between px-2.5 py-2 rounded-lg bg-white/[0.03] border border-white/10 cursor-pointer hover:bg-white/[0.05]">
                    <span>Inverted Canopy Shell</span>
                    <input
                      type="checkbox"
                      checked={showCanopyShell}
                      onChange={(e) => setShowCanopyShell(e.target.checked)}
                      className="accent-sky-400"
                    />
                  </label>
                  <label className="flex items-center justify-between px-2.5 py-2 rounded-lg bg-white/[0.03] border border-white/10 cursor-pointer hover:bg-white/[0.05]">
                    <span>Raymarched SDF Pilot & HUD</span>
                    <input
                      type="checkbox"
                      checked={showSdfPilot}
                      onChange={(e) => setShowSdfPilot(e.target.checked)}
                      className="accent-emerald-400"
                    />
                  </label>
                  <label className="flex items-center justify-between px-2.5 py-2 rounded-lg bg-white/[0.03] border border-white/10 cursor-pointer hover:bg-white/[0.05]">
                    <span>Afterburner Plumes</span>
                    <input
                      type="checkbox"
                      checked={showPlumes}
                      onChange={(e) => setShowPlumes(e.target.checked)}
                      className="accent-sky-400"
                    />
                  </label>
                </div>
              </div>

              {/* SDF Cockpit Element Tuner + Clipboard Export */}
              <div className="pt-3 border-t border-white/10 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono uppercase tracking-wider text-white/50">
                    Cockpit Element Tuner
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={handleResetAllCockpit}
                      className="px-2 py-1 rounded-md text-[10px] font-mono bg-white/5 hover:bg-white/15 text-white/70 hover:text-white border border-white/10 flex items-center gap-1 transition-colors"
                      title="Reset all cockpit elements to defaults"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>All</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyCockpitTuning}
                      className={`px-2 py-1 rounded-md text-[10px] font-mono border flex items-center gap-1 transition-colors ${
                        copiedCockpitTuning
                          ? 'bg-emerald-500/25 border-emerald-400/45 text-emerald-200'
                          : 'bg-sky-500/20 hover:bg-sky-500/30 border-sky-400/40 text-sky-100'
                      }`}
                      title="Copy JSON offsets, rotations, and scales to clipboard for pasting in chat"
                    >
                      {copiedCockpitTuning ? (
                        <>
                          <Check className="w-3 h-3" />
                          <span>Copied!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Element Picker */}
                <div className="grid grid-cols-5 gap-1">
                  {COCKPIT_ELEMENT_META.map((meta) => {
                    const active = selectedCockpitElem === meta.id;
                    const dirty = isElemModified(cockpitTuning[meta.id]);
                    return (
                      <button
                        key={meta.id}
                        type="button"
                        onClick={() => setSelectedCockpitElem(meta.id)}
                        title={meta.hint}
                        className={`relative px-1.5 py-1.5 rounded-md border text-[10px] font-mono text-center transition-colors ${
                          active
                            ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-100 font-semibold'
                            : 'bg-white/[0.03] border-white/10 text-white/70 hover:text-white hover:bg-white/[0.06]'
                        }`}
                      >
                        {meta.label}
                        {dirty && (
                          <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-amber-400" />
                        )}
                      </button>
                    );
                  })}
                </div>

                {(() => {
                  const activeMeta =
                    COCKPIT_ELEMENT_META.find((m) => m.id === selectedCockpitElem) ??
                    COCKPIT_ELEMENT_META[0];
                  const activeTransform = cockpitTuning[selectedCockpitElem];
                  const posAxes: { idx: 0 | 1 | 2; label: string }[] = [
                    { idx: 0, label: 'Pos X (Right)' },
                    { idx: 1, label: 'Pos Y (Up)' },
                    { idx: 2, label: 'Pos Z (Fwd)' },
                  ];
                  const rotAxes: { idx: 0 | 1 | 2; label: string }[] = [
                    { idx: 0, label: 'Pitch (X)' },
                    { idx: 1, label: 'Yaw (Y)' },
                    { idx: 2, label: 'Roll (Z)' },
                  ];

                  return (
                    <div className="p-2.5 rounded-xl bg-white/[0.03] border border-white/10 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] text-white/55 truncate">
                          {activeMeta.hint}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleResetCockpitElem(selectedCockpitElem)}
                          className="text-[10px] font-mono text-white/55 hover:text-white shrink-0 underline decoration-white/20"
                        >
                          Reset {activeMeta.label}
                        </button>
                      </div>

                      {/* Position Sliders */}
                      <div className="space-y-1.5">
                        {posAxes.map(({ idx, label }) => {
                          const val = activeTransform.pos[idx];
                          return (
                            <div key={label} className="space-y-0.5">
                              <div className="flex items-center justify-between text-[10px] font-mono tabular-nums">
                                <span className="text-white/60">{label}</span>
                                <span className="text-emerald-200">
                                  {val >= 0 ? `+${val.toFixed(3)}` : val.toFixed(3)}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateCockpitAxis(
                                      selectedCockpitElem,
                                      'pos',
                                      idx,
                                      Math.max(-0.35, Number((val - 0.005).toFixed(4)))
                                    )
                                  }
                                  className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-white/15 text-[10px] font-mono text-white/75"
                                >
                                  -
                                </button>
                                <input
                                  type="range"
                                  min={-0.35}
                                  max={0.35}
                                  step={0.005}
                                  value={val}
                                  onChange={(e) =>
                                    updateCockpitAxis(
                                      selectedCockpitElem,
                                      'pos',
                                      idx,
                                      parseFloat(e.target.value)
                                    )
                                  }
                                  className="flex-1 accent-emerald-400 h-1.5 cursor-pointer"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateCockpitAxis(
                                      selectedCockpitElem,
                                      'pos',
                                      idx,
                                      Math.min(0.35, Number((val + 0.005).toFixed(4)))
                                    )
                                  }
                                  className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-white/15 text-[10px] font-mono text-white/75"
                                >
                                  +
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Rotation Sliders */}
                      <div className="pt-1.5 border-t border-white/10 space-y-1.5">
                        {rotAxes.map(({ idx, label }) => {
                          const val = activeTransform.rotDeg[idx];
                          return (
                            <div key={label} className="space-y-0.5">
                              <div className="flex items-center justify-between text-[10px] font-mono tabular-nums">
                                <span className="text-white/60">{label}</span>
                                <span className="text-sky-200">
                                  {val > 0 ? `+${val.toFixed(0)}°` : `${val.toFixed(0)}°`}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateCockpitAxis(
                                      selectedCockpitElem,
                                      'rotDeg',
                                      idx,
                                      Math.max(-60, Math.round(val - 1))
                                    )
                                  }
                                  className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-white/15 text-[10px] font-mono text-white/75"
                                >
                                  -
                                </button>
                                <input
                                  type="range"
                                  min={-60}
                                  max={60}
                                  step={1}
                                  value={val}
                                  onChange={(e) =>
                                    updateCockpitAxis(
                                      selectedCockpitElem,
                                      'rotDeg',
                                      idx,
                                      parseFloat(e.target.value)
                                    )
                                  }
                                  className="flex-1 accent-sky-400 h-1.5 cursor-pointer"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateCockpitAxis(
                                      selectedCockpitElem,
                                      'rotDeg',
                                      idx,
                                      Math.min(60, Math.round(val + 1))
                                    )
                                  }
                                  className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-white/15 text-[10px] font-mono text-white/75"
                                >
                                  +
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Uniform Scale Slider */}
                      <div className="pt-1.5 border-t border-white/10 space-y-0.5">
                        <div className="flex items-center justify-between text-[10px] font-mono tabular-nums">
                          <span className="text-white/60">Scale</span>
                          <span className="text-amber-200">
                            {activeTransform.scale.toFixed(2)}×
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.5}
                          max={1.6}
                          step={0.02}
                          value={activeTransform.scale}
                          onChange={(e) =>
                            updateCockpitScale(selectedCockpitElem, parseFloat(e.target.value))
                          }
                          className="w-full accent-amber-400 h-1.5 cursor-pointer"
                        />
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* SDF Cockpit Diagnostics */}
              {builtinStats && (
                <div className="pt-3 border-t border-white/10 space-y-2">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-white/50">
                    SDF Cockpit Diagnostics
                  </div>
                  <div className="p-2.5 rounded-xl bg-white/[0.03] border border-white/10 space-y-1.5 text-[11px] font-mono tabular-nums">
                    <div className="flex justify-between gap-2">
                      <span className="text-white/45">Triangles / Meshes:</span>
                      <span className="text-white/85">
                        {builtinStats.totalTriangles.toLocaleString()} / {builtinStats.meshCount}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-white/45">Pilot Deck Pos:</span>
                      <span className="text-emerald-200">{fmtVec3(builtinStats.pilotPos)}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-white/45">SDF Volume (W×H×L):</span>
                      <span className="text-sky-200">
                        {builtinStats.sdfBoxSize[0].toFixed(2)}×{builtinStats.sdfBoxSize[1].toFixed(2)}×
                        {builtinStats.sdfBoxSize[2].toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-white/45">Shader Pipeline:</span>
                      <span className="text-emerald-300">GLSL3 · 48-step SDF</span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="px-3 py-2 border-t border-white/10 text-[11px] text-white/45 flex items-center justify-between gap-2 shrink-0">
              <span className="truncate font-mono">{currentModelFileLabel}</span>
              <span className="shrink-0">Built-in airframe</span>
            </div>
          </aside>
        )}

        {sidebarOpen && viewerSource === 'dnm' && (
          <aside className="w-80 lg:w-96 shrink-0 bg-neutral-950 border-l border-white/10 flex flex-col min-h-0">
            {/* Collapsible Local DNM Drag & Drop Sector + Screensaver Suitability Check */}
            <div className="border-b border-white/10 shrink-0">
              <div className="flex items-center justify-between gap-2 px-3 py-2">
                <button
                  type="button"
                  onClick={() => setTestDropOpen((v) => !v)}
                  className="flex-1 min-w-0 flex items-center gap-1.5 text-left group"
                  title={testDropOpen ? 'Collapse Test Local DNM' : 'Expand Test Local DNM'}
                >
                  {testDropOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-white/55 group-hover:text-white shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-white/55 group-hover:text-white shrink-0" />
                  )}
                  <span className="text-[11px] font-mono uppercase tracking-wider text-white/70 group-hover:text-white truncate">
                    Test Local DNM
                  </span>
                  {!testDropOpen && modelStats && (
                    <span className="ml-auto text-[10px] font-mono tabular-nums text-white/45 flex items-center gap-1.5 shrink-0">
                      {customModels.length > 0 && (
                        <span className="text-sky-300">{customModels.length} local</span>
                      )}
                      {suitabilityWarnings.length === 0 ? (
                        <span className="inline-flex items-center gap-0.5 text-emerald-300">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Ready</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-0.5 text-amber-300">
                          <AlertTriangle className="w-3 h-3" />
                          <span>Check</span>
                        </span>
                      )}
                    </span>
                  )}
                </button>
                {customModels.length > 0 && (
                  <button
                    onClick={handleClearCustomModels}
                    className="text-[11px] text-white/50 hover:text-rose-300 transition-colors shrink-0"
                    title="Remove all dropped local models"
                  >
                    Clear ({customModels.length})
                  </button>
                )}
              </div>

              {testDropOpen && (
                <div className="px-3 pb-3 space-y-2.5">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className={`w-full rounded-lg border border-dashed px-3 py-2.5 text-left transition-colors flex items-center gap-2.5 ${
                      isDraggingFile
                        ? 'border-sky-400 bg-sky-500/15 text-sky-100'
                        : 'border-white/20 hover:border-sky-400/60 bg-white/[0.03] hover:bg-white/[0.06] text-white/80'
                    }`}
                  >
                    <Upload className="w-4 h-4 text-sky-400 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium text-white truncate">
                        Drop .dnm / .srf files here
                      </div>
                      <div className="text-[11px] text-white/50 truncate">
                        or click to browse · test before adding to screensaver
                      </div>
                    </div>
                  </button>

                  {dropFeedback && (
                    <div
                      className={`flex items-start justify-between gap-2 text-[11px] px-2 py-1.5 rounded-md border ${
                        dropFeedback.type === 'error'
                          ? 'bg-rose-500/10 border-rose-400/30 text-rose-200'
                          : 'bg-sky-500/10 border-sky-400/25 text-sky-200'
                      }`}
                    >
                      <span className="leading-snug">{dropFeedback.message}</span>
                      <button
                        onClick={() => setDropFeedback(null)}
                        className="text-white/45 hover:text-white shrink-0"
                        title="Dismiss"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  )}

                  {/* Dropped Local Models Queue */}
                  {customModels.length > 0 && (
                    <div className="max-h-24 overflow-y-auto space-y-1 pr-0.5">
                      {customModels.map((cm) => {
                        const isActive = cm.id === modelId;
                        const kb = Math.max(1, Math.round(cm.sizeBytes / 1024));
                        return (
                          <div
                            key={cm.id}
                            className={`flex items-center gap-1.5 px-2 py-1 rounded-md text-xs transition-colors ${
                              isActive
                                ? 'bg-sky-500/20 text-white border border-sky-400/40'
                                : 'bg-white/[0.03] hover:bg-white/10 text-white/75 border border-transparent'
                            }`}
                          >
                            <FileCode2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                            <button
                              onClick={() => setModelId(cm.id)}
                              className="flex-1 min-w-0 text-left font-mono truncate"
                              title={cm.fileName}
                            >
                              {cm.fileName}
                            </button>
                            <span className="text-[10px] font-mono tabular-nums text-white/45 shrink-0">
                              {kb} KB
                            </span>
                            <button
                              onClick={() => handleRemoveCustomModel(cm.id)}
                              className="p-0.5 rounded text-white/40 hover:text-rose-300 hover:bg-white/10 shrink-0"
                              title={`Remove ${cm.fileName}`}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Compact Screensaver Suitability Diagnostics */}
                  {modelStats && (
                    <div className="pt-1.5 border-t border-white/10 space-y-1 text-[11px] font-mono tabular-nums">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-white/75">
                          {modelStats.visibleFaces.toLocaleString()} /{' '}
                          {modelStats.totalFaces.toLocaleString()} faces · {modelStats.frameCount}{' '}
                          parts
                        </span>
                        {suitabilityWarnings.length === 0 ? (
                          <span className="inline-flex items-center gap-1 text-emerald-300 shrink-0">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Ready</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-300 shrink-0">
                            <AlertTriangle className="w-3 h-3" />
                            <span>Check</span>
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-white/50 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span>
                          Size {modelStats.rawSize[0].toFixed(1)}×{modelStats.rawSize[1].toFixed(1)}
                          ×{modelStats.rawSize[2].toFixed(1)}
                        </span>
                        <span>·</span>
                        <span>Wings {modelStats.variableWingCount}</span>
                        <span>·</span>
                        <span>Burner {modelStats.afterburnerCount}</span>
                        <span>·</span>
                        <span>Canopy {modelStats.hasCockpit ? 'Yes' : 'No'}</span>
                      </div>
                      {suitabilityWarnings.map((w, idx) => (
                        <div
                          key={idx}
                          className="text-[10px] text-amber-300/90 leading-snug font-sans"
                        >
                          {w}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Selected Part Details Card */}
            <div className="p-3 border-b border-white/10 shrink-0 max-h-[52vh] overflow-y-auto">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-mono uppercase tracking-wider text-white/50">
                  Selected Piece
                </span>
                {selectedPart && (
                  <button
                    onClick={() => {
                      setSelectedNodeIndex(null);
                      if (isolatedNodeIndex !== null) setIsolatedNodeIndex(null);
                    }}
                    className="text-[11px] text-white/50 hover:text-white"
                  >
                    Clear
                  </button>
                )}
              </div>

              {selectedPart ? (
                <div className="space-y-2">
                  {/* Clickable Hierarchy Breadcrumb */}
                  {selectedAncestors.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1 text-[10px] font-mono bg-white/5 border border-white/10 rounded-lg px-2 py-1.5">
                      <GitBranch className="w-3 h-3 text-sky-400 shrink-0 mr-0.5" />
                      {selectedAncestors[0]?.parentIndex === null && (
                        <span className="text-[9px] text-white/35 mr-0.5">root:</span>
                      )}
                      {selectedAncestors.map((anc, i) => {
                        const isLast = i === selectedAncestors.length - 1;
                        return (
                          <React.Fragment key={anc.index}>
                            {i > 0 && <span className="text-white/30">›</span>}
                            <button
                              onClick={() => setSelectedNodeIndex(anc.index)}
                              className={`px-1 py-0.5 rounded transition-colors ${
                                isLast
                                  ? 'bg-amber-400/20 text-amber-300 font-semibold'
                                  : 'text-white/65 hover:text-white hover:bg-white/10'
                              }`}
                              title={`${anc.nodeType} "${anc.name}" (${anc.fil || 'pivot'})`}
                            >
                              {anc.name}
                              {anc.nodeType === 'LIN' && (
                                <span className="text-[9px] text-sky-300/80 ml-0.5">LIN</span>
                              )}
                            </button>
                          </React.Fragment>
                        );
                      })}
                    </div>
                  )}

                  {/* Clickable Direct Children Strip */}
                  {selectedChildren.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1 text-[10px] font-mono bg-white/[0.03] border border-white/10 rounded-lg px-2 py-1.5">
                      <span className="text-white/40 mr-0.5">
                        Children ({selectedChildren.length}):
                      </span>
                      {selectedChildren.map((child) => (
                        <button
                          key={child.index}
                          onClick={() => setSelectedNodeIndex(child.index)}
                          className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-sky-500/20 text-white/75 hover:text-sky-200 border border-white/10 transition-colors"
                          title={`${child.nodeType} "${child.name}" (${child.fil || 'pivot'})`}
                        >
                          {child.name}
                          {child.nodeType === 'LIN' && (
                            <span className="text-[9px] text-sky-300/80 ml-0.5">LIN</span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="p-2.5 rounded-xl bg-sky-500/10 border border-sky-400/30 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-mono text-sm font-bold text-amber-300 truncate select-text">
                          {selectedPart.name || '(unnamed)'}
                        </span>
                        <span className="text-[9px] font-mono px-1 py-0.5 rounded bg-sky-500/20 text-sky-200 shrink-0">
                          {selectedPart.nodeType}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/10 text-white/80 shrink-0">
                        CLA {selectedPart.cla}
                      </span>
                    </div>

                    <div className="grid grid-cols-[auto_1fr] gap-x-2.5 gap-y-0.5 text-[11px] font-mono tabular-nums">
                      <div className="text-white/45">FIL:</div>
                      <div className="text-sky-200 truncate select-text">
                        {selectedPart.fil || '(pivot / none)'}
                      </div>
                      <div className="text-white/45">Parent / Ch:</div>
                      <div className="text-white/85 truncate select-text">
                        {selectedPart.parentName || '(root)'} / {selectedPart.childCount}
                        {selectedPart.hasGeometry
                          ? ` · ${selectedPart.faceCount}f / ${selectedPart.vertexCount}v`
                          : ''}
                      </div>
                      <div className="text-white/45">Base POS:</div>
                      <div className="text-white/75 truncate select-text">
                        {`${selectedPart.pos.x.toFixed(2)}, ${selectedPart.pos.y.toFixed(
                          2
                        )}, ${selectedPart.pos.z.toFixed(2)} (d:${selectedPart.pos.disp ? 1 : 0})`}
                      </div>
                      <div className="text-white/45">Base HPB:</div>
                      <div className="text-white/75 truncate select-text">
                        {`${selectedPart.pos.h}, ${selectedPart.pos.p}, ${selectedPart.pos.b} (${fmtDeg3(
                          hpbToDeg3(selectedPart.pos.h, selectedPart.pos.p, selectedPart.pos.b)
                        )})`}
                      </div>
                      <div className="text-white/45">CNT:</div>
                      <div className="text-white/75 truncate select-text">
                        {fmtVec3(selectedPart.cnt)}
                      </div>
                    </div>

                    {/* Real-Time Applied Transform (updates live across Flight / Raw POS / STA 0..2) */}
                    <div className="pt-2 border-t border-white/10 space-y-1 text-[10px] font-mono tabular-nums">
                      <div className="flex items-center justify-between gap-2">
                        <span className="uppercase tracking-wider text-sky-300">
                          Live Transform ({poseMode})
                        </span>
                        <span className="text-amber-300">
                          {selectedPart.activeStateIndex !== null
                            ? `STA ${selectedPart.activeStateIndex}${
                                poseMode === 'sta-2' && selectedPart.stateCount < 3
                                  ? ' (clamped)'
                                  : ''
                              }`
                            : 'Base POS only'}
                        </span>
                      </div>
                      <div className="grid grid-cols-[auto_1fr] gap-x-2.5 gap-y-0.5">
                        <div className="text-white/45">Local Pos:</div>
                        <div className="text-emerald-200 truncate select-text">
                          {fmtVec3(selectedPart.localPos)}
                        </div>
                        <div className="text-white/45">Local HPB:</div>
                        <div className="text-emerald-200 truncate select-text">
                          {fmtDeg3(selectedPart.localRotDeg)}
                        </div>
                        <div className="text-white/45">Model Pos:</div>
                        <div className="text-amber-200 truncate select-text">
                          {fmtVec3(selectedPart.modelPos)}
                        </div>
                        <div className="text-white/45">Model HPB:</div>
                        <div className="text-amber-200 truncate select-text">
                          {fmtDeg3(selectedPart.modelRotDeg)}
                        </div>
                      </div>
                    </div>

                    {/* All STA States Table (clickable to jump directly to STA 0 / 1 / 2) */}
                    {selectedPart.states.length > 0 && (
                      <div className="pt-2 border-t border-white/10 space-y-1">
                        <div className="text-[10px] font-mono uppercase tracking-wider text-white/45">
                          States ({selectedPart.stateCount}
                          {selectedPart.isVariableWing
                            ? ' · Wing'
                            : selectedPart.isAfterburner
                            ? ' · Burner'
                            : selectedPart.isCockpit
                            ? ' · Cockpit'
                            : ''}
                          )
                        </div>
                        <div className="space-y-1">
                          {selectedPart.states.map((st, idx) => {
                            const isActive = selectedPart.activeStateIndex === idx;
                            const targetPose: DnmPoseOverrideMode | null =
                              idx === 0 ? 'sta-0' : idx === 1 ? 'sta-1' : idx === 2 ? 'sta-2' : null;
                            return (
                              <button
                                key={idx}
                                type="button"
                                disabled={!targetPose}
                                onClick={() => targetPose && setPoseMode(targetPose)}
                                className={`w-full text-left px-2 py-1 rounded-md border text-[10px] font-mono tabular-nums transition-colors ${
                                  isActive
                                    ? 'bg-amber-400/15 border-amber-400/40 text-amber-100'
                                    : 'bg-neutral-950/60 border-white/10 text-white/65 hover:text-white hover:border-white/25'
                                }`}
                                title={
                                  targetPose ? `Switch pose to STA ${idx}` : `STA ${idx} raw values`
                                }
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className={isActive ? 'text-amber-300 font-semibold' : 'text-sky-300'}>
                                    STA {idx}
                                  </span>
                                  <span className="text-white/45">d:{st.disp ? 1 : 0}</span>
                                </div>
                                <div className="truncate select-text">
                                  pos: {st.x.toFixed(2)}, {st.y.toFixed(2)}, {st.z.toFixed(2)}
                                </div>
                                <div className="truncate text-white/75 select-text">
                                  hpb: {st.h}, {st.p}, {st.b} ({fmtDeg3(hpbToDeg3(st.h, st.p, st.b))})
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Action Buttons for Selected Part */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      onClick={handleCopyBugReport}
                      className="flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-neutral-950 text-xs font-semibold transition-colors"
                      title="Copy part path, POS, active STA, and live Local/Model transforms"
                    >
                      {copiedReport ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedReport ? 'Copied!' : 'Copy Diagnostic'}</span>
                    </button>

                    <button
                      onClick={() => handleTogglePartVisible(selectedPart)}
                      className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white/85 text-xs font-medium flex items-center gap-1 transition-colors"
                      title={
                        !selectedPart.hasGeometry && selectedPart.childCount > 0
                          ? selectedIsEffectivelyVisible
                            ? 'Hide all pieces inside this subtree'
                            : 'Show all pieces inside this subtree'
                          : selectedIsEffectivelyVisible
                          ? 'Hide this piece'
                          : 'Show this piece'
                      }
                    >
                      {selectedIsEffectivelyVisible ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {!selectedPart.hasGeometry && selectedPart.childCount > 0
                          ? selectedIsEffectivelyVisible
                            ? 'Hide Tree'
                            : 'Show Tree'
                          : selectedIsEffectivelyVisible
                          ? 'Hide'
                          : 'Show'}
                      </span>
                    </button>

                    <button
                      onClick={() =>
                        setIsolatedNodeIndex((prev) =>
                          prev === selectedPart.index ? null : selectedPart.index
                        )
                      }
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                        isolatedNodeIndex === selectedPart.index
                          ? 'bg-amber-500/25 text-amber-200 border-amber-400/40'
                          : 'bg-white/5 hover:bg-white/15 text-white/80 border-white/10'
                      }`}
                    >
                      {isolatedNodeIndex === selectedPart.index ? 'Un-isolate' : 'Isolate'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="p-3 rounded-xl bg-white/5 border border-white/10 text-xs text-white/55 leading-relaxed">
                  Click any piece directly on the 3D model—or expand the hierarchy tree below—to
                  inspect its parent chain, highlight it, and copy its exact name.
                </div>
              )}
            </div>

            {/* Hierarchy Tree Header & Search */}
            <div className="p-3 pb-2 border-b border-white/10 space-y-2 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-mono uppercase tracking-wider text-white/50 flex items-center gap-1.5">
                  <GitBranch className="w-3 h-3 text-sky-400" />
                  <span>
                    Hierarchy ({filteredParts.length}/{parts.length})
                  </span>
                </span>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() =>
                      setCollapsedNodes((prev) => {
                        if (prev.size > 0) return new Set();
                        const allParents = new Set<number>();
                        for (const p of parts) {
                          if (p.childCount > 0 && p.depth >= 1) allParents.add(p.index);
                        }
                        return allParents;
                      })
                    }
                    className="text-[10px] font-mono text-white/55 hover:text-white"
                    title="Expand or collapse tree branches"
                  >
                    {collapsedNodes.size > 0 ? 'Expand' : 'Collapse'}
                  </button>

                  <label
                    className="flex items-center gap-1 text-[11px] text-white/55 cursor-pointer"
                    title="Include leaf pivot/LIN nodes with no mesh"
                  >
                    <input
                      type="checkbox"
                      checked={showEmptyFrames}
                      onChange={(e) => setShowEmptyFrames(e.target.checked)}
                      className="accent-sky-400"
                    />
                    <span>Pivots</span>
                  </label>

                  {hasVisibilityOverrides && (
                    <button
                      onClick={handleResetVisibility}
                      className="text-[11px] text-amber-300 hover:text-amber-200 flex items-center gap-1"
                      title="Reset all hidden/isolated parts"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Reset</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-white/40 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter by name, FIL, LIN, CLA..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-neutral-900 border border-white/10 text-xs text-white placeholder:text-white/35 focus:outline-none focus:border-sky-400"
                />
              </div>
            </div>

            {/* Scrollable Indented Hierarchy Tree */}
            <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
              {filteredParts.map((part) => {
                const isSelected = part.index === selectedNodeIndex;
                const isCollapsed = collapsedNodes.has(part.index);
                const visualDepth = Math.min(part.depth, 10);
                return (
                  <div
                    key={part.index}
                    ref={(el) => {
                      if (el) partRowRefs.current.set(part.index, el);
                      else partRowRefs.current.delete(part.index);
                    }}
                    className={`relative flex items-center gap-1 pr-2 py-1 rounded-lg text-xs transition-colors ${
                      isSelected
                        ? 'bg-sky-500/20 border border-sky-400/40 text-white'
                        : 'hover:bg-white/5 border border-transparent text-white/75'
                    }`}
                    style={{ paddingLeft: `${visualDepth * 12 + 4}px` }}
                  >
                    {/* Vertical depth guide lines */}
                    {visualDepth > 0 &&
                      Array.from({ length: visualDepth }, (_, level) => (
                        <span
                          key={level}
                          aria-hidden="true"
                          style={{ left: `${level * 12 + 10}px` }}
                          className="pointer-events-none absolute top-0 bottom-0 w-px bg-white/10"
                        />
                      ))}
                    {/* Expand / Collapse Branch Toggle */}
                    {part.childCount > 0 ? (
                      <button
                        onClick={() => handleToggleCollapse(part.index)}
                        className="p-0.5 rounded hover:bg-white/10 text-white/50 hover:text-white shrink-0"
                        title={isCollapsed ? 'Expand children' : 'Collapse children'}
                      >
                        {isCollapsed ? (
                          <ChevronRight className="w-3 h-3" />
                        ) : (
                          <ChevronDown className="w-3 h-3" />
                        )}
                      </button>
                    ) : (
                      <span className="w-4 shrink-0 flex items-center justify-center text-white/20 text-[10px]">
                        ·
                      </span>
                    )}

                    {/* Visibility Toggle */}
                    {part.hasGeometry ? (
                      <button
                        onClick={() => handleTogglePartVisible(part)}
                        className={`p-0.5 rounded hover:bg-white/10 shrink-0 ${
                          part.visible ? 'text-white/65' : 'text-white/25'
                        }`}
                        title={part.visible ? 'Hide part' : 'Show part'}
                      >
                        {part.visible ? (
                          <Eye className="w-3 h-3" />
                        ) : (
                          <EyeOff className="w-3 h-3" />
                        )}
                      </button>
                    ) : (
                      <span
                        className="px-1 py-0.5 rounded bg-white/5 text-[9px] font-mono text-sky-300/75 shrink-0"
                        title={`${part.nodeType} pivot node`}
                      >
                        {part.nodeType}
                      </span>
                    )}

                    <button
                      onClick={() => setSelectedNodeIndex(part.index)}
                      className="flex-1 min-w-0 text-left pl-0.5"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span
                          className={`font-mono truncate ${
                            isSelected
                              ? 'text-amber-300 font-semibold'
                              : part.hasGeometry
                              ? 'text-white/90'
                              : 'text-white/60'
                          }`}
                        >
                          {part.name || '(unnamed)'}
                        </span>
                        <span className="text-[10px] font-mono tabular-nums text-white/40 shrink-0">
                          {part.depth > 8 ? `L${part.depth} · ` : ''}
                          {part.hasGeometry
                            ? `C${part.cla} · ${part.faceCount}f`
                            : `C${part.cla} · ${part.childCount}ch`}
                        </span>
                      </div>
                      {part.fil && (
                        <div className="text-[10px] font-mono text-sky-200/60 truncate">
                          {part.fil}
                        </div>
                      )}
                    </button>
                  </div>
                );
              })}

              {filteredParts.length === 0 && (
                <div className="py-6 text-center text-xs text-white/40">
                  No matching parts found.
                </div>
              )}
            </div>

            {/* Footer Credit */}
            <div className="px-3 py-2 border-t border-white/10 text-[11px] text-white/45 flex items-center justify-between gap-2 shrink-0">
              <span className="truncate font-mono">{currentModelFileLabel}</span>
              <span className="shrink-0">
                {activeCustomModel ? 'Local file' : getModelCreditLabel(modelId)}
              </span>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
