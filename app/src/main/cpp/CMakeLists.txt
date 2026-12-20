cmake_minimum_required(VERSION 3.22)
project(starbell LANGUAGES C CXX)

set(LLAMA_SRC "" CACHE PATH "Path to a llama.cpp source tree (v1.2.0 or newer)")

if(NOT EXISTS "${LLAMA_SRC}/CMakeLists.txt")
    message(FATAL_ERROR "LLAMA_SRC must point to the llama.cpp source tree")
endif()

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

# Static-link llama.cpp and the CPU backend into one small JNI library.
set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_COMMON OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_TOOLS OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_SERVER OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_APP OFF CACHE BOOL "" FORCE)
set(LLAMA_OPENSSL OFF CACHE BOOL "" FORCE)
set(LLAMA_USE_SYSTEM_GGML OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_IS_DEV OFF CACHE BOOL "" FORCE)
# No OpenMP and no CPU dispatch bundle: Snapdragon 660 is ARMv8.0-A.
set(GGML_OPENMP OFF CACHE BOOL "" FORCE)
set(GGML_NATIVE OFF CACHE BOOL "" FORCE)
set(GGML_BACKEND_DL OFF CACHE BOOL "" FORCE)
set(GGML_LLAMAFILE OFF CACHE BOOL "" FORCE)

add_subdirectory("${LLAMA_SRC}" "${CMAKE_CURRENT_BINARY_DIR}/llama.cpp" EXCLUDE_FROM_ALL)

# unicode-data.cpp is a large generated table; at -O3 on armeabi-v7a it can take
# 15+ minutes for a single translation unit. -O1 keeps it fast without affecting
# the hot inference kernels in ggml/llama.
if(EXISTS "${LLAMA_SRC}/src/unicode-data.cpp")
    set_source_files_properties("${LLAMA_SRC}/src/unicode-data.cpp" PROPERTIES COMPILE_OPTIONS "-O1")
endif()

add_library(starbell SHARED starbell_jni.cpp)
target_include_directories(starbell PRIVATE
    "${LLAMA_SRC}/include"
    "${LLAMA_SRC}/ggml/include"
)
target_link_libraries(starbell PRIVATE llama ggml log)
target_compile_options(starbell PRIVATE -O3 -fvisibility=hidden -ffunction-sections -fdata-sections)
target_link_options(starbell PRIVATE -Wl,--gc-sections -Wl,--exclude-libs,ALL)
