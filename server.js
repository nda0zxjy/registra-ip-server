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