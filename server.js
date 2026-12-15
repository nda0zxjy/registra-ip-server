const express = require("express");
const cors = require("cors");
const multer = require("multer");
const fs = require("fs");
const path = require("path");

const PORT = 4000;
const UPLOADS_DIR = path.join(__dirname, "uploads");
const OBRAS_DIR = path.join(__dirname, "data", "obras");

// Crea las carpetas si no existen
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(OBRAS_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOADS_DIR),
  filename: (req, file, cb) => {
    const limpio = path.basename(file.originalname).replace(/[^\w.\-]/g, "_");
    cb(null, `${Date.now()}-${limpio}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 }, // 20 MB
});

const app = express();
app.use(cors());
app.use(express.json());
app.use("/uploads", express.static(UPLOADS_DIR));

function borrarArchivo(file) {
  if (file) fs.unlink(file.path, () => {});
}

function generarFolio() {
  return `OBRA-${Date.now()}`;
}

// POST /obras: recibe el archivo y los metadatos
app.post("/obras", upload.single("archivo"), (req, res) => {
  const { titulo, categoria, descripcion = "", autor = "Anónimo" } = req.body;

  if (!req.file) {
    return res.status(400).json({ error: "Falta el archivo de la obra." });
  }
  if (!titulo || titulo.trim().length < 5 || !categoria) {
    borrarArchivo(req.file);
    return res
      .status(400)
      .json({ error: "El título (mínimo 5 caracteres) y la categoría son obligatorios." });
  }

  // El folio se usa como nombre de archivo, así que se limpia
  const folio = (req.body.folio || generarFolio()).replace(/[^\w\-]/g, "");
  const rutaJson = path.join(OBRAS_DIR, `${folio}.json`);

  if (fs.existsSync(rutaJson)) {
    borrarArchivo(req.file);
    return res.status(409).json({ error: `El folio ${folio} ya existe.` });
  }

  const obra = {
    folio,
    titulo: titulo.trim(),
    categoria,
    descripcion: descripcion.trim(),
    autor,
    archivo: {
      nombreOriginal: req.file.originalname,
      nombreGuardado: req.file.filename,
      tipo: req.file.mimetype,
      tamano: req.file.size,
      url: `/uploads/${req.file.filename}`,
    },
    fechaRegistro: new Date().toISOString(),
  };

  fs.writeFile(rutaJson, JSON.stringify(obra, null, 2), (err) => {
    if (err) {
      borrarArchivo(req.file);
      return res.status(500).json({ error: "No se pudo guardar la obra." });
    }
    res.status(201).json({ mensaje: "Obra registrada.", obra });
  });
});

// GET /obras: lista todas las obras registradas
app.get("/obras", (req, res) => {
  fs.readdir(OBRAS_DIR, (err, archivos) => {
    if (err) return res.status(500).json({ error: "No se pudo leer las obras." });

    try {
      const obras = archivos
        .filter((nombre) => nombre.endsWith(".json"))
        .map((nombre) => JSON.parse(fs.readFileSync(path.join(OBRAS_DIR, nombre), "utf8")))
        .sort((a, b) => b.fechaRegistro.localeCompare(a.fechaRegistro));
      res.json(obras);
    } catch {
      res.status(500).json({ error: "Hay un JSON dañado en data/obras." });
    }
  });
});

   // GET /obras/:folio: una sola obra
   app.get("/obras/:folio", (req, res) => {
     const folio = req.params.folio.replace(/[^\w\-]/g, "");
     const ruta = path.join(OBRAS_DIR, `${folio}.json`);
     fs.readFile(ruta, "utf8", (err, contenido) => {
       if (err) return res.status(404).json({ error: "Obra no encontrada." });
       res.json(JSON.parse(contenido));
     });
   });

// similitud backend
// Palabras que no aportan significado y se ignoran al comparar
const PALABRAS_VACIAS = new Set([
  "de", "la", "el", "los", "las", "un", "una", "unos", "unas", "y", "o", "en",
  "que", "por", "con", "para", "del", "al", "se", "su", "sus", "es", "lo",
  "como", "mas", "pero", "sin", "sobre", "este", "esta", "estos", "estas",
]);

// Convierte un texto en un conjunto de palabras clave:
// minúsculas, sin acentos, sin signos, sin palabras vacías ni de 1-2 letras
function extraerPalabras(texto = "") {
  const palabras = texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((palabra) => palabra.length > 2 && !PALABRAS_VACIAS.has(palabra));
  return new Set(palabras);
}

// Palabras clave que aparecen en los dos textos
function palabrasEnComun(a, b) {
  const palabrasB = extraerPalabras(b);
  return [...extraerPalabras(a)].filter((palabra) => palabrasB.has(palabra));
}

// Devuelve un porcentaje de 0 a 100
function compararTextos(a, b) {
  const palabrasA = extraerPalabras(a);
  const palabrasB = extraerPalabras(b);
  const unicas = new Set([...palabrasA, ...palabrasB]);
  if (unicas.size === 0) return 0;

  const comunes = [...palabrasA].filter((palabra) => palabrasB.has(palabra)).length;
  return Math.round((comunes / unicas.size) * 100);
}

// GET /obras/:folio/similares: las 3 obras más parecidas a la indicada
app.get("/obras/:folio/similares", (req, res) => {
  const folio = req.params.folio.replace(/[^\w\-]/g, "");

  let obras;
  try {
    obras = fs
      .readdirSync(OBRAS_DIR)
      .filter((nombre) => nombre.endsWith(".json"))
      .map((nombre) => JSON.parse(fs.readFileSync(path.join(OBRAS_DIR, nombre), "utf8")));
  } catch {
    return res.status(500).json({ error: "No se pudieron leer las obras." });
  }

  const original = obras.find((obra) => obra.folio === folio);
  if (!original) return res.status(404).json({ error: "Obra no encontrada." });

  const textoOriginal = `${original.titulo} ${original.descripcion || ""}`;

  const similares = obras
    .filter((obra) => obra.folio !== folio)
    .map((obra) => {
      const texto = `${obra.titulo} ${obra.descripcion || ""}`;
      return {
        obra,
        similitud: compararTextos(textoOriginal, texto),
        palabrasComunes: palabrasEnComun(textoOriginal, texto),
      };
    })
    .sort((a, b) => b.similitud - a.similitud)
    .slice(0, 3);

  res.json({ original, similares });
});

// 7. casos


const CASOS_DIR = path.join(__dirname, "data", "casos");
fs.mkdirSync(CASOS_DIR, { recursive: true });

const PREFIJO_CASO = "CASO-0229"; // CASO-<últimos 4 dígitos de tu boleta>
const ESTADOS = ["Reportado", "En revisión", "Resuelto"];

// Orden lógico: cada estado solo puede avanzar al siguiente
const TRANSICIONES = {
  Reportado: "En revisión",
  "En revisión": "Resuelto",
};

function limpiarFolio(folio) {
  return String(folio).replace(/[^\w\-]/g, "");
}

function leerObra(folio) {
  try {
    const ruta = path.join(OBRAS_DIR, `${limpiarFolio(folio)}.json`);
    return JSON.parse(fs.readFileSync(ruta, "utf8"));
  } catch {
    return null;
  }
}

function leerCasos() {
  return fs
    .readdirSync(CASOS_DIR)
    .filter((nombre) => nombre.endsWith(".json"))
    .map((nombre) => JSON.parse(fs.readFileSync(path.join(CASOS_DIR, nombre), "utf8")));
}

// CASO-0229-001, CASO-0229-002, ...
function siguienteFolioCaso() {
  const numeros = leerCasos()
    .map((caso) => parseInt(caso.folio.split("-").pop(), 10))
    .filter(Number.isFinite);
  const siguiente = (numeros.length ? Math.max(...numeros) : 0) + 1;
  return `${PREFIJO_CASO}-${String(siguiente).padStart(3, "0")}`;
}

// POST /casos: crea un caso nuevo en estado "Reportado"
app.post("/casos", (req, res) => {
  const { folioObraOriginal, folioObraSospechosa, porcentajeSimilitud } = req.body ?? {};

  const original = leerObra(folioObraOriginal);
  const sospechosa = leerObra(folioObraSospechosa);
  if (!original || !sospechosa) {
    return res.status(400).json({ error: "Las dos obras deben existir." });
  }
  if (original.folio === sospechosa.folio) {
    return res.status(400).json({ error: "Una obra no puede reportarse contra sí misma." });
  }

  const porcentaje = Number(porcentajeSimilitud);
  if (!Number.isFinite(porcentaje) || porcentaje < 0 || porcentaje > 100) {
    return res.status(400).json({ error: "El porcentaje de similitud debe estar entre 0 y 100." });
  }

  const duplicado = leerCasos().find(
    (caso) =>
      caso.folioObraOriginal === original.folio &&
      caso.folioObraSospechosa === sospechosa.folio &&
      caso.estado !== "Resuelto"
  );
  if (duplicado) {
    return res
      .status(409)
      .json({ error: `Ya existe el caso ${duplicado.folio} para estas dos obras.` });
  }

  const ahora = new Date().toISOString();
  const caso = {
    folio: siguienteFolioCaso(),
    folioObraOriginal: original.folio,
    folioObraSospechosa: sospechosa.folio,
    porcentajeSimilitud: Math.round(porcentaje),
    estado: "Reportado",
    fechaReporte: ahora,
    fechaEstado: ahora, // desde cuándo está en su estado actual
    historial: [{ estado: "Reportado", fecha: ahora }],
  };

  fs.writeFileSync(path.join(CASOS_DIR, `${caso.folio}.json`), JSON.stringify(caso, null, 2));
  res.status(201).json({ mensaje: "Caso creado.", caso });
});

// GET /casos: todos los casos, con el título de cada obra
app.get("/casos", (req, res) => {
  try {
    const casos = leerCasos()
      .sort((a, b) => a.folio.localeCompare(b.folio))
      .map((caso) => ({
        ...caso,
        tituloOriginal: leerObra(caso.folioObraOriginal)?.titulo ?? caso.folioObraOriginal,
        tituloSospechosa: leerObra(caso.folioObraSospechosa)?.titulo ?? caso.folioObraSospechosa,
      }));
    res.json(casos);
  } catch {
    res.status(500).json({ error: "No se pudieron leer los casos." });
  }
});

// PATCH /casos/:folio/estado: cambia el estado de un caso
app.patch("/casos/:folio/estado", (req, res) => {
  const folio = limpiarFolio(req.params.folio);
  const rutaCaso = path.join(CASOS_DIR, `${folio}.json`);

  let caso;
  try {
    caso = JSON.parse(fs.readFileSync(rutaCaso, "utf8"));
  } catch {
    return res.status(404).json({ error: "Caso no encontrado." });
  }

  const nuevoEstado = (req.body ?? {}).estado;
  if (!ESTADOS.includes(nuevoEstado)) {
    return res.status(400).json({ error: `Estado inválido. Usa: ${ESTADOS.join(", ")}.` });
  }

  // COMMIT 4: validación de transiciones (Reportado → En revisión → Resuelto).
  // Para el commit 1, comenta este bloque; para el commit 4, descoméntalo.
  if (TRANSICIONES[caso.estado] !== nuevoEstado) {
    const permitido = TRANSICIONES[caso.estado];
    return res.status(400).json({
      error: permitido
        ? `Transición inválida: un caso "${caso.estado}" solo puede pasar a "${permitido}".`
        : `Transición inválida: el caso ya está "${caso.estado}" y no puede cambiar.`,
    });
  }

  const ahora = new Date().toISOString();
  caso.estado = nuevoEstado;
  caso.fechaEstado = ahora;
  caso.historial.push({ estado: nuevoEstado, fecha: ahora });

  fs.writeFileSync(rutaCaso, JSON.stringify(caso, null, 2));
  res.json({ mensaje: "Estado actualizado.", caso });
});


// Errores de multer (por ejemplo, archivo demasiado grande)
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: err.message });
  }
  res.status(500).json({ error: "Error del servidor." });
});

app.listen(PORT, () => {
  console.log(`Servidor REGISTRA-IP en http://localhost:${PORT}`);
});