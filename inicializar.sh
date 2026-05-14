#!/bin/bash

# Colores para que se vea bonito en consola
GREEN='\033[1;32m'
BLUE='\033[1;36m'
YELLOW='\033[1;33m'
NC='\033[0m' # Sin color

echo -e "\n${GREEN}🚀 Iniciando Proyecto Populis (Visualizador de Ideas)...${NC}\n"

# Esta función se activa cuando presionas Ctrl+C
# Se encarga de matar (cerrar) ambos servidores de un golpe.
cleanup() {
    echo -e "\n${YELLOW}🛑 Cerrando todos los servicios. ¡Hasta luego!${NC}"
    # Matar los procesos hijos anotados
    kill $BACKEND_PID 2>/dev/null
    kill $FRONTEND_PID 2>/dev/null
    exit 0
}

# "Atrapar" el Ctrl+C para limpiar todo correctamente
trap cleanup SIGINT SIGTERM

# 1. Levantar el Backend
echo -e "${BLUE}>>> Iniciando Backend (FastAPI / Puerto 8000)...${NC}"
cd backend || exit
# Activamos el entorno virtual e iniciamos uvicorn
source venv/bin/activate
uvicorn main:app --host 0.0.0.0 --port 8000 --reload &
BACKEND_PID=$!
cd ..

# 2. Levantar el Frontend
echo -e "${BLUE}>>> Iniciando Frontend (React/Vite)...${NC}"
cd frontend || exit
npm run dev -- --host &
FRONTEND_PID=$!
cd ..

echo -e "\n${GREEN}✅ Ambos servicios están corriendo en segundo plano.${NC}"
echo -e "- Backend guardando logs en: backend/backend_logs.txt"
echo -e "- Frontend debería estar disponible en tu navegador en http://localhost:5174 (O 5173)\n"
echo -e "${YELLOW}Mantén esta ventana abierta. Presiona (Ctrl + C) para apagar todo de forma segura.${NC}\n"

# Pausa vitalicia para mantener el script abierto, esperando un Ctrl+C
wait $FRONTEND_PID $BACKEND_PID
