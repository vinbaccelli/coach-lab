# run.sh file.mts : runs a script of mine with the app's own code
TSX_TSCONFIG_PATH=/home/user/coach-lab/tsconfig.json timeout 1500 node --import /home/user/coach-lab/node_modules/tsx/dist/loader.mjs "$@"
