import axiosClient from "@/config/axios.config";

export const fetchCourses = async () => {
  return await axiosClient.get("/course").then((res) => res.data);
};

export const getCourseWithFiles = async () => {
  const res = await axiosClient.get('/course/getCourseWithFiles');
  return res.data;
}

export const uploadFile = async (data: { userID: any; courseId: any, file: File }) => {
  const formData = new FormData();
  formData.append('file', data.file);
  formData.append('userID', data.userID);
  formData.append('courseId', data.courseId);
  // axiosClient gửi kèm cookie đăng nhập; ghi đè Content-Type JSON mặc định để axios giữ nguyên FormData.
  const res = await axiosClient.post('/chat/semantic-chunk', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return res.data
}

export const deleteFile = async (data: { id: string }) => {
  const res = await axiosClient.delete('/course/file', { params: { id: data.id } });
  return res.data;
}

export const createCourse = async (data: { id: string, name: string }) => {
  const res = await axiosClient.post('/course', data);
  return res.data;
}

export const updateCourse = async (data: { _id: string, name: string, id: string }) => {
  return await axiosClient.patch(`/course/${data._id}`, { name: data.name, id: data.id }).then((res) => res.data);
}

export const deleteCourse = async (data: { id: string }) => {
  return await axiosClient.delete(`/course/${data.id}`).then((res) => res.data);
}